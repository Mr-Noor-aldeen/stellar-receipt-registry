use crate::{AgentEscrow, AgentEscrowClient, CLAIMED, OPEN, PAID, REFUNDED, SUBMITTED};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token, Address, BytesN, Env,
};

struct World {
    env: Env,
    escrow: AgentEscrowClient<'static>,
    token: token::Client<'static>,
    sac: token::StellarAssetClient<'static>,
    owner: Address,
    worker: Address,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let sac_contract = env.register_stellar_asset_contract_v2(admin.clone());
    let token_addr = sac_contract.address();
    let contract_id = env.register(AgentEscrow, ());
    let escrow = AgentEscrowClient::new(&env, &contract_id);
    escrow.init(&token_addr);
    let token = token::Client::new(&env, &token_addr);
    let sac = token::StellarAssetClient::new(&env, &token_addr);
    let owner = Address::generate(&env);
    let worker = Address::generate(&env);
    sac.mint(&owner, &1_000);
    World { env, escrow, token, sac, owner, worker }
}

fn hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn happy_path_pays_the_worker_only_after_acceptance() {
    let w = world();
    let id = w.escrow.post(&w.owner, &250, &(w.env.ledger().timestamp() + 86_400));
    assert_eq!(id, 1);
    assert_eq!(w.token.balance(&w.owner), 750);
    assert_eq!(w.token.balance(&w.escrow.address), 250);
    assert_eq!(w.escrow.get(&id).status, OPEN);

    w.escrow.claim(&w.worker, &id);
    assert_eq!(w.escrow.get(&id).status, CLAIMED);
    assert_eq!(w.token.balance(&w.worker), 0, "claiming pays nothing");

    w.escrow.submit(&w.worker, &id, &hash(&w.env, 7));
    assert_eq!(w.escrow.get(&id).status, SUBMITTED);
    assert_eq!(w.token.balance(&w.worker), 0, "submitting pays nothing");

    w.escrow.accept(&w.owner, &id);
    assert_eq!(w.escrow.get(&id).status, PAID);
    assert_eq!(w.token.balance(&w.worker), 250);
    assert_eq!(w.token.balance(&w.escrow.address), 0, "escrow holds nothing after settlement");
    assert_eq!(w.escrow.get(&id).result_hash, hash(&w.env, 7));
}

#[test]
fn owner_refunds_only_after_the_deadline() {
    let w = world();
    let deadline = w.env.ledger().timestamp() + 1_000;
    let id = w.escrow.post(&w.owner, &400, &deadline);
    w.escrow.claim(&w.worker, &id);
    assert_eq!(w.token.balance(&w.owner), 600);
    w.env.ledger().set_timestamp(deadline + 1);
    w.escrow.refund(&w.owner, &id);
    assert_eq!(w.escrow.get(&id).status, REFUNDED);
    assert_eq!(w.token.balance(&w.owner), 1_000);
    assert_eq!(w.token.balance(&w.worker), 0);
}

#[test]
#[should_panic(expected = "deadline has not passed")]
fn refund_before_deadline_is_refused() {
    let w = world();
    let id = w.escrow.post(&w.owner, &100, &(w.env.ledger().timestamp() + 1_000));
    w.escrow.refund(&w.owner, &id);
}

#[test]
#[should_panic(expected = "nothing submitted to accept")]
fn cannot_accept_work_that_was_never_submitted() {
    let w = world();
    let id = w.escrow.post(&w.owner, &100, &(w.env.ledger().timestamp() + 1_000));
    w.escrow.claim(&w.worker, &id);
    w.escrow.accept(&w.owner, &id);
}

#[test]
#[should_panic(expected = "task is settled")]
fn a_paid_task_cannot_be_refunded() {
    let w = world();
    let deadline = w.env.ledger().timestamp() + 1_000;
    let id = w.escrow.post(&w.owner, &100, &deadline);
    w.escrow.claim(&w.worker, &id);
    w.escrow.submit(&w.worker, &id, &hash(&w.env, 1));
    w.escrow.accept(&w.owner, &id);
    w.env.ledger().set_timestamp(deadline + 1);
    w.escrow.refund(&w.owner, &id);
}

#[test]
#[should_panic(expected = "task is not open")]
fn a_claimed_task_cannot_be_claimed_twice() {
    let w = world();
    let other = Address::generate(&w.env);
    let id = w.escrow.post(&w.owner, &100, &(w.env.ledger().timestamp() + 1_000));
    w.escrow.claim(&w.worker, &id);
    w.escrow.claim(&other, &id);
}

#[test]
#[should_panic(expected = "not the claimed worker")]
fn a_stranger_cannot_submit_someone_elses_task() {
    let w = world();
    let other = Address::generate(&w.env);
    let id = w.escrow.post(&w.owner, &100, &(w.env.ledger().timestamp() + 1_000));
    w.escrow.claim(&w.worker, &id);
    w.escrow.submit(&other, &id, &hash(&w.env, 2));
}

#[test]
#[should_panic(expected = "amount must be positive")]
fn posting_zero_is_refused() {
    let w = world();
    w.escrow.post(&w.owner, &0, &(w.env.ledger().timestamp() + 1_000));
}

#[test]
fn count_tracks_every_posted_task() {
    let w = world();
    assert_eq!(w.escrow.count(), 0);
    let a = w.escrow.post(&w.owner, &10, &(w.env.ledger().timestamp() + 1_000));
    let b = w.escrow.post(&w.owner, &20, &(w.env.ledger().timestamp() + 1_000));
    assert_eq!((a, b, w.escrow.count()), (1, 2, 2));
}
