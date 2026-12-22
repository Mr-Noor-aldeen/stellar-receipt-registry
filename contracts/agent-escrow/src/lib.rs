#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, BytesN, Env};

// Task lifecycle. Numbers rather than an enum so the JS/TS clients read the
// status straight off the contract without decoding an enum wrapper.
pub const OPEN: u32 = 0;
pub const CLAIMED: u32 = 1;
pub const SUBMITTED: u32 = 2;
pub const PAID: u32 = 3;
pub const REFUNDED: u32 = 4;

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Token,
    Count,
    Task(u64),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Task {
    pub id: u64,
    pub owner: Address,
    pub worker: Option<Address>,
    pub amount: i128,
    pub deadline: u64,
    pub status: u32,
    pub result_hash: BytesN<32>,
}

fn read_task(env: &Env, id: u64) -> Task {
    env.storage().persistent().get(&DataKey::Task(id)).expect("no such task")
}

fn write_task(env: &Env, task: &Task) {
    env.storage().persistent().set(&DataKey::Task(task.id), task);
}

fn read_token(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Token).expect("not initialised")
}

#[contract]
pub struct AgentEscrow;

#[contractimpl]
impl AgentEscrow {
    /// Point the escrow at the token it settles in. Called once per deployment.
    pub fn init(env: Env, token: Address) {
        if env.storage().instance().has(&DataKey::Token) {
            panic!("already initialised");
        }
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Count, &0u64);
    }

    pub fn token(env: Env) -> Address {
        read_token(&env)
    }

    /// Post a task and move the money into the contract in the same call, so a
    /// task that exists is always a task that is funded.
    pub fn post(env: Env, owner: Address, amount: i128, deadline: u64) -> u64 {
        owner.require_auth();
        if amount <= 0 {
            panic!("amount must be positive");
        }
        let token_addr = read_token(&env);
        token::Client::new(&env, &token_addr).transfer(
            &owner,
            &env.current_contract_address(),
            &amount,
        );
        let mut count: u64 = env.storage().instance().get(&DataKey::Count).unwrap_or(0);
        count += 1;
        let task = Task {
            id: count,
            owner: owner.clone(),
            worker: None,
            amount,
            deadline,
            status: OPEN,
            result_hash: BytesN::from_array(&env, &[0u8; 32]),
        };
        write_task(&env, &task);
        env.storage().instance().set(&DataKey::Count, &count);
        count
    }

    /// A worker takes an open task. Only the worker can later submit it.
    pub fn claim(env: Env, worker: Address, id: u64) {
        worker.require_auth();
        let mut task = read_task(&env, id);
        if task.status != OPEN {
            panic!("task is not open");
        }
        task.worker = Some(worker.clone());
        task.status = CLAIMED;
        write_task(&env, &task);
    }

    /// The worker records a hash of what was delivered, before anyone is paid.
    pub fn submit(env: Env, worker: Address, id: u64, result_hash: BytesN<32>) {
        worker.require_auth();
        let mut task = read_task(&env, id);
        if task.status != CLAIMED {
            panic!("task is not claimed");
        }
        if task.worker.clone().unwrap() != worker {
            panic!("not the claimed worker");
        }
        task.result_hash = result_hash;
        task.status = SUBMITTED;
        write_task(&env, &task);
    }

    /// The owner accepts the work and the contract pays the worker.
    pub fn accept(env: Env, owner: Address, id: u64) {
        owner.require_auth();
        let mut task = read_task(&env, id);
        if task.owner != owner {
            panic!("not the owner");
        }
        if task.status != SUBMITTED {
            panic!("nothing submitted to accept");
        }
        let token_addr = read_token(&env);
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &task.worker.clone().unwrap(),
            &task.amount,
        );
        task.status = PAID;
        write_task(&env, &task);
    }

    /// After the deadline, the owner takes unspent money back. A paid task can
    /// never be refunded, and a refunded task can never be paid.
    pub fn refund(env: Env, owner: Address, id: u64) {
        owner.require_auth();
        let mut task = read_task(&env, id);
        if task.owner != owner {
            panic!("not the owner");
        }
        if task.status == PAID || task.status == REFUNDED {
            panic!("task is settled");
        }
        if env.ledger().timestamp() <= task.deadline {
            panic!("deadline has not passed");
        }
        let token_addr = read_token(&env);
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &owner,
            &task.amount,
        );
        task.status = REFUNDED;
        write_task(&env, &task);
    }

    pub fn get(env: Env, id: u64) -> Task {
        read_task(&env, id)
    }

    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::Count).unwrap_or(0)
    }
}

#[cfg(test)]
mod test;
