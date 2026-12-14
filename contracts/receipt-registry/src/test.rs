#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, Address, BytesN, Env, Symbol};

fn setup(env: &Env) -> (ReceiptRegistryClient<'_>, Address) {
    env.mock_all_auths();
    let seller = Address::generate(env);
    let contract_id = env.register(ReceiptRegistry, ());
    let client = ReceiptRegistryClient::new(env, &contract_id);
    client.init(&seller);
    (client, seller)
}

fn hash(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

#[test]
fn records_a_receipt_and_reads_it_back() {
    let env = Env::default();
    let (client, seller) = setup(&env);
    let payer = Address::generate(&env);
    let endpoint = Symbol::new(&env, "summarize");

    assert_eq!(client.seller(), seller);
    assert_eq!(client.count(), 0);

    let index = client.record(&endpoint, &payer, &1000, &hash(&env, 1));
    assert_eq!(index, 0);
    assert_eq!(client.count(), 1);

    let receipt = client.get(&0);
    assert_eq!(receipt.endpoint, endpoint);
    assert_eq!(receipt.payer, payer);
    assert_eq!(receipt.amount, 1000);
    assert_eq!(receipt.tx_hash, hash(&env, 1));
}

#[test]
fn totals_are_per_endpoint_and_per_payer() {
    let env = Env::default();
    let (client, _seller) = setup(&env);
    let payer_one = Address::generate(&env);
    let payer_two = Address::generate(&env);
    let summarize = Symbol::new(&env, "summarize");
    let price_feed = Symbol::new(&env, "price_feed");

    client.record(&summarize, &payer_one, &1000, &hash(&env, 1));
    client.record(&price_feed, &payer_two, &500, &hash(&env, 2));
    client.record(&summarize, &payer_two, &1000, &hash(&env, 3));

    assert_eq!(client.total_for_endpoint(&summarize), 2000);
    assert_eq!(client.total_for_endpoint(&price_feed), 500);
    assert_eq!(client.total_for_payer(&payer_one), 1000);
    assert_eq!(client.total_for_payer(&payer_two), 1500);
    assert_eq!(client.count(), 3);
}

#[test]
fn the_same_transaction_hash_cannot_be_counted_twice() {
    let env = Env::default();
    let (client, _seller) = setup(&env);
    let payer = Address::generate(&env);
    let endpoint = Symbol::new(&env, "summarize");

    client.record(&endpoint, &payer, &1000, &hash(&env, 7));
    let second = client.try_record(&endpoint, &payer, &1000, &hash(&env, 7));

    assert_eq!(second, Err(Ok(Error::DuplicateTxHash)));
    assert_eq!(client.count(), 1);
    assert_eq!(client.total_for_endpoint(&endpoint), 1000);
}

#[test]
fn a_zero_or_negative_amount_is_rejected() {
    let env = Env::default();
    let (client, _seller) = setup(&env);
    let payer = Address::generate(&env);
    let endpoint = Symbol::new(&env, "summarize");

    assert_eq!(
        client.try_record(&endpoint, &payer, &0, &hash(&env, 4)),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(
        client.try_record(&endpoint, &payer, &-5, &hash(&env, 5)),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(client.count(), 0);
}

#[test]
fn only_the_seller_can_record() {
    let env = Env::default();
    let seller = Address::generate(&env);
    let contract_id = env.register(ReceiptRegistry, ());
    let client = ReceiptRegistryClient::new(&env, &contract_id);
    client.init(&seller);

    let payer = Address::generate(&env);
    let endpoint = Symbol::new(&env, "summarize");

    // No auth mocked at all: the seller's require_auth must fail.
    let result = client.try_record(&endpoint, &payer, &1000, &hash(&env, 9));
    assert!(result.is_err());
    assert_eq!(client.count(), 0);
}

#[test]
fn init_runs_once() {
    let env = Env::default();
    let (client, _seller) = setup(&env);
    let other = Address::generate(&env);
    assert_eq!(client.try_init(&other), Err(Ok(Error::AlreadyInitialized)));
}

#[test]
fn reading_before_init_or_past_the_end_fails() {
    let env = Env::default();
    let contract_id = env.register(ReceiptRegistry, ());
    let client = ReceiptRegistryClient::new(&env, &contract_id);

    assert_eq!(client.try_seller(), Err(Ok(Error::NotInitialized)));
    assert_eq!(client.count(), 0);

    let (client, _seller) = setup(&env);
    assert!(client.try_get(&0).is_err());
}

#[test]
fn index_of_finds_the_receipt_for_a_hash() {
    let env = Env::default();
    let (client, _seller) = setup(&env);
    let payer = Address::generate(&env);
    let endpoint = Symbol::new(&env, "summarize");

    client.record(&endpoint, &payer, &1000, &hash(&env, 11));
    client.record(&endpoint, &payer, &2000, &hash(&env, 12));

    assert_eq!(client.index_of(&hash(&env, 11)), Some(0));
    assert_eq!(client.index_of(&hash(&env, 12)), Some(1));
    assert_eq!(client.index_of(&hash(&env, 13)), None);
}
