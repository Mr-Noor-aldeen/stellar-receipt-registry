const usdc = (atomic) => (Number(atomic || 0) / 1e7).toFixed(7);
const short = (value, head = 6, tail = 4) =>
  !value ? "" : value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;

function row(cells, className) {
  const tr = document.createElement("tr");
  if (className) tr.className = className;
  for (const [content, isNum, extraClass] of cells) {
    const td = document.createElement("td");
    td.className = [isNum ? "num" : "", extraClass || ""].filter(Boolean).join(" ");
    if (content instanceof Node) td.append(content);
    else td.textContent = content;
    tr.append(td);
  }
  return tr;
}

function paymentBlock(payment) {
  const block = document.createElement("div");
  block.className = payment.chain_verified ? "payment" : "payment pending";

  const what = document.createElement("span");
  what.className = "what";
  what.textContent = payment.endpoint || "unknown endpoint";

  const amount = document.createElement("span");
  amount.className = "amt";
  amount.textContent = `${usdc(payment.amount_atomic)} USDC`;

  const meta = document.createElement("span");
  meta.className = "meta";
  const time = document.createElement("span");
  time.textContent = payment.settled_at ? new Date(payment.settled_at).toLocaleString() : "";
  const payer = document.createElement("code");
  payer.textContent = short(payment.payer, 6, 4) || "unknown payer";
  const tx = link(`https://stellar.expert/explorer/testnet/tx/${payment.tx_hash}`, short(payment.tx_hash, 8, 6));
  meta.append(time, payer, tx);
  if (payment.chain_verified) {
    const verified = document.createElement("span");
    verified.textContent = "amount and payee read from the chain";
    meta.append(verified);
  }
  if (payment.contract_verified) {
    const receipt = document.createElement("span");
    receipt.textContent = `receipt #${payment.receipt_index} in the registry contract`;
    meta.append(receipt);
  } else if (payment.chain_mismatch || payment.chain_failed) {
    const rejected = document.createElement("span");
    rejected.textContent = `not counted: ${payment.chain_mismatch || payment.chain_failed}`;
    meta.append(rejected);
  }

  block.append(what, amount, meta);
  return block;
}

function link(href, text) {
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noreferrer";
  const code = document.createElement("code");
  code.textContent = text;
  a.append(code);
  return a;
}

async function refresh() {
  const stats = await (await fetch("/api/stats")).json();
  document.getElementById("earned").textContent = usdc(stats.totals.amount_atomic);
  document.getElementById("payments").textContent = stats.totals.confirmed_payments;
  document.getElementById("payers").textContent = stats.totals.distinct_payers;
  document.getElementById("pending").textContent =
    stats.totals.pending_payments + (stats.totals.rejected_payments ? ` (${stats.totals.rejected_payments} rejected)` : "");

  const contractLine = document.getElementById("contract-line");
  document.getElementById("in-contract").textContent = stats.totals.in_contract;
  if (stats.registry) {
    const parts = Object.entries(stats.registry.totals || {})
      .map(([endpoint, atomic]) => `${endpoint} ${usdc(atomic)}`)
      .join(", ");
    contractLine.textContent =
      `Registry contract ${stats.registry.contract} holds ${stats.registry.count} receipts (${parts}), ` +
      `read ${new Date(stats.registry.read_at).toLocaleTimeString()}.`;
  } else {
    contractLine.textContent =
      "No registry contract configured, so receipts are not read from the chain. Set REGISTRY_CONTRACT_ID to turn this on.";
  }

  const endpointRows = document.getElementById("endpoints");
  endpointRows.replaceChildren(
    ...stats.endpoints.map((entry) =>
      row([
        [entry.endpoint],
        [entry.payments, true],
        [entry.distinct_payers, true, "agents"],
        [usdc(entry.amount_atomic), true],
      ]),
    ),
  );

  document
    .getElementById("payments-list")
    .replaceChildren(...stats.payments.map((payment) => paymentBlock(payment)));
  document.getElementById("empty").hidden = stats.payments.length > 0;
}

refresh();
setInterval(refresh, 2000);
