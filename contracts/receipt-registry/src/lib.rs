#![no_std]

//! Receipt registry: the seller writes one receipt per settled payment, and
//! anyone can read the totals back from the chain instead of trusting the
//! seller's own database. A receipt carries the endpoint, the payer, the amount
//! and the transaction hash it came from. The same transaction hash cannot be
//! recorded twice, so a receipt cannot be counted twice.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub endpoint: Symbol,
    pub payer: Address,
    pub amount: i128,
    pub tx_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Seller,
    Count,
    Receipt(u32),
    EndpointTotal(Symbol),
    PayerTotal(Address),
    HashIndex(BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    AmountNotPositive = 3,
    DuplicateTxHash = 4,
    NoSuchReceipt = 5,
}

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 500_000;

#[contract]
pub struct ReceiptRegistry;

#[contractimpl]
impl ReceiptRegistry {
    /// Set the seller once. The seller is the only address allowed to record.
    pub fn init(env: Env, seller: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Seller) {
            return Err(Error::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Seller, &seller);
        env.storage().instance().set(&DataKey::Count, &0u32);
        Ok(())
    }

    /// Record one settled payment. Requires the seller's authorization.
    /// Returns the receipt's index, counting from zero.
    pub fn record(
        env: Env,
        endpoint: Symbol,
        payer: Address,
        amount: i128,
        tx_hash: BytesN<32>,
    ) -> Result<u32, Error> {
        let seller: Address = env
            .storage()
            .instance()
            .get(&DataKey::Seller)
            .ok_or(Error::NotInitialized)?;
        seller.require_auth();

        if amount <= 0 {
            return Err(Error::AmountNotPositive);
        }
        if env
            .storage()
            .persistent()
            .has(&DataKey::HashIndex(tx_hash.clone()))
        {
            return Err(Error::DuplicateTxHash);
        }

        let index: u32 = env.storage().instance().get(&DataKey::Count).unwrap_or(0);
        let receipt = Receipt {
            endpoint: endpoint.clone(),
            payer: payer.clone(),
            amount,
            tx_hash: tx_hash.clone(),
        };

        let receipt_key = DataKey::Receipt(index);
        env.storage().persistent().set(&receipt_key, &receipt);
        env.storage()
            .persistent()
            .extend_ttl(&receipt_key, TTL_THRESHOLD, TTL_EXTEND_TO);

        let hash_key = DataKey::HashIndex(tx_hash);
        env.storage().persistent().set(&hash_key, &(index + 1));
        env.storage()
            .persistent()
            .extend_ttl(&hash_key, TTL_THRESHOLD, TTL_EXTEND_TO);

        let endpoint_key = DataKey::EndpointTotal(endpoint);
        let endpoint_total: i128 = env
            .storage()
            .persistent()
            .get(&endpoint_key)
            .unwrap_or(0);
        env.storage()
            .persistent()
            .set(&endpoint_key, &(endpoint_total + amount));
        env.storage()
            .persistent()
            .extend_ttl(&endpoint_key, TTL_THRESHOLD, TTL_EXTEND_TO);

        let payer_key = DataKey::PayerTotal(payer);
        let payer_total: i128 = env.storage().persistent().get(&payer_key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&payer_key, &(payer_total + amount));
        env.storage()
            .persistent()
            .extend_ttl(&payer_key, TTL_THRESHOLD, TTL_EXTEND_TO);

        env.storage().instance().set(&DataKey::Count, &(index + 1));
        Ok(index)
    }

    pub fn seller(env: Env) -> Result<Address, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Seller)
            .ok_or(Error::NotInitialized)
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Count).unwrap_or(0)
    }

    pub fn get(env: Env, index: u32) -> Result<Receipt, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(index))
            .ok_or(Error::NoSuchReceipt)
    }

    pub fn total_for_endpoint(env: Env, endpoint: Symbol) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::EndpointTotal(endpoint))
            .unwrap_or(0)
    }

    pub fn total_for_payer(env: Env, payer: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::PayerTotal(payer))
            .unwrap_or(0)
    }

    /// Index of the receipt recorded for this transaction hash, or None.
    pub fn index_of(env: Env, tx_hash: BytesN<32>) -> Option<u32> {
        env.storage()
            .persistent()
            .get::<DataKey, u32>(&DataKey::HashIndex(tx_hash))
            .map(|stored| stored - 1)
    }
}

mod test;
