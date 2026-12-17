import pg from "pg";

const { Pool } = pg;

const DEMO_ACCOUNT = "1234567890";

const DIRECTORY = [
  { accountNumber: "1234567890", accountName: "DEMO USER", bankCode: "014", bankName: "BCA", balance: 25_000_000, status: "ACTIVE" },
  { accountNumber: "9876543210", accountName: "SITI RAHMA", bankCode: "002", bankName: "BRI", balance: 8_500_000, status: "ACTIVE" },
  { accountNumber: "1122334455", accountName: "BUDI SANTOSO", bankCode: "008", bankName: "Mandiri", balance: 15_200_000, status: "ACTIVE" },
  { accountNumber: "5566778899", accountName: "DEWI LESTARI", bankCode: "009", bankName: "BNI", balance: 4_300_000, status: "ACTIVE" },
  { accountNumber: "9988776655", accountName: "ANDI WIJAYA", bankCode: "022", bankName: "CIMB Niaga", balance: 9_100_000, status: "ACTIVE" },
  { accountNumber: "6677889900", accountName: "LINDA KUSUMA", bankCode: "013", bankName: "Permata", balance: 6_700_000, status: "ACTIVE" },
  { accountNumber: "4455667788", accountName: "RIZKY PRATAMA", bankCode: "011", bankName: "Danamon", balance: 3_250_000, status: "ACTIVE" },
  { accountNumber: "3344556677", accountName: "AGUS SETIAWAN", bankCode: "200", bankName: "BTN", balance: 12_400_000, status: "ACTIVE" },
  { accountNumber: "1000000001", accountName: "CLOSED ACCOUNT", bankCode: "008", bankName: "Mandiri", balance: 0, status: "CLOSED" },
];

export async function openStore() {
  const pool = new Pool({
    host: required("DATABASE_HOST"),
    port: Number(process.env.DATABASE_PORT || 5432),
    database: required("DATABASE_NAME"),
    user: required("DATABASE_USER"),
    password: required("DATABASE_PASSWORD"),
    max: 10,
  });
  await waitForDatabase(pool);
  await migrate(pool);
  const existing = await pool.query("SELECT COUNT(*)::int AS count FROM ledger_accounts");
  if (existing.rows[0].count === 0) {
    await seed(pool);
  }
  return createStore(pool);
}

function createStore(pool) {
  let chain = Promise.resolve();

  function withLock(work) {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  return {
    reset() {
      return withLock(() => seed(pool));
    },

    getBalance(accountNumber) {
      return withLock(() => readBalance(pool, accountNumber));
    },

    getStatement(accountNumber) {
      return withLock(() => readStatement(pool, accountNumber));
    },

    mutate(posting) {
      return withLock(() => applyMutation(pool, posting));
    },
  };
}

async function migrate(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ledger_accounts (
      account_number TEXT PRIMARY KEY,
      account_name TEXT NOT NULL,
      bank_code TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      balance BIGINT NOT NULL,
      status TEXT NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      account_number TEXT NOT NULL REFERENCES ledger_accounts(account_number),
      posted_at TIMESTAMPTZ NOT NULL,
      entry_type TEXT NOT NULL,
      amount BIGINT NOT NULL,
      fee BIGINT NOT NULL,
      balance_after BIGINT NOT NULL,
      description TEXT,
      channel TEXT,
      status TEXT,
      reference TEXT,
      counterparty TEXT
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS ledger_entries_account_posted_idx
    ON ledger_entries (account_number, posted_at DESC)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ledger_postings (
      reference TEXT PRIMARY KEY,
      response JSONB NOT NULL
    )
  `);
}

async function seed(pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM ledger_postings");
    await client.query("DELETE FROM ledger_entries");
    await client.query("DELETE FROM ledger_accounts");
    for (const entry of DIRECTORY) {
      await client.query(
        `INSERT INTO ledger_accounts (account_number, account_name, bank_code, bank_name, balance, status)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [entry.accountNumber, entry.accountName, entry.bankCode, entry.bankName, entry.balance, entry.status],
      );
    }
    for (const entry of seedStatement(Date.now())) {
      await client.query(
        `INSERT INTO ledger_entries
          (id, account_number, posted_at, entry_type, amount, fee, balance_after, description, channel, status, reference, counterparty)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          entry.id,
          DEMO_ACCOUNT,
          entry.postedAt,
          entry.type,
          entry.amount,
          entry.fee,
          entry.balanceAfter,
          entry.description,
          entry.channel,
          entry.status,
          entry.reference,
          entry.counterparty,
        ],
      );
    }
    await client.query("COMMIT");
    return { reset: true, accounts: DIRECTORY.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function seedStatement(now) {
  return [
    {
      id: "FT-SEED-BF-002",
      postedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      type: "DEBIT",
      amount: 150000,
      fee: 2500,
      balanceAfter: 25000000,
      description: "BI-Fast transfer to SITI RAHMA",
      channel: "BI_FAST",
      status: "SUCCESS",
      reference: "FT-SEED-BF-002",
      counterparty: "SITI RAHMA · 9876543210",
    },
    {
      id: "FT-SEED-RT-001",
      postedAt: new Date(now - 26 * 60 * 60 * 1000).toISOString(),
      type: "DEBIT",
      amount: 500000,
      fee: 6500,
      balanceAfter: 25152500,
      description: "Real-time transfer to BUDI SANTOSO",
      channel: "REALTIME",
      status: "SUCCESS",
      reference: "FT-SEED-RT-001",
      counterparty: "BUDI SANTOSO · 1122334455",
    },
  ];
}

async function readBalance(pool, accountNumber) {
  const result = await pool.query(
    `SELECT account_number, account_name, bank_code, bank_name, balance, status
     FROM ledger_accounts WHERE account_number = $1`,
    [accountNumber],
  );
  if (result.rowCount === 0) return missing(accountNumber);
  return { status: 200, body: view(result.rows[0]) };
}

async function readStatement(pool, accountNumber) {
  const account = await pool.query("SELECT account_number FROM ledger_accounts WHERE account_number = $1", [accountNumber]);
  if (account.rowCount === 0) return missing(accountNumber);
  const entries = await pool.query(
    `SELECT id, posted_at, entry_type, amount, fee, balance_after, description, channel, status, reference, counterparty
     FROM ledger_entries
     WHERE account_number = $1
     ORDER BY posted_at DESC
     LIMIT 40`,
    [accountNumber],
  );
  return {
    status: 200,
    body: {
      accountNumber,
      currency: "IDR",
      entries: entries.rows.map(entryView),
    },
  };
}

async function applyMutation(pool, posting) {
  const accountNumber = String(posting?.accountNumber || "");
  const direction = posting?.direction;
  const amount = posting?.amount;
  const fee = direction === "DEBIT" ? Number(posting?.fee || 0) : 0;
  const reference = posting?.reference ? String(posting.reference) : "";

  if (!/^\d{10}$/.test(accountNumber)) {
    return problem(400, "INVALID_ACCOUNT", false, "Account number must be 10 digits.", "Use a sandbox account number.");
  }
  if (direction !== "DEBIT" && direction !== "CREDIT") {
    return problem(400, "INVALID_DIRECTION", false, "Direction must be DEBIT or CREDIT.", "Retry the payment from the app.");
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    return problem(400, "INVALID_AMOUNT", false, "Amount must be a positive whole rupiah value.", "Send amount as an integer.");
  }
  if (!Number.isInteger(fee) || fee < 0) {
    return problem(400, "INVALID_FEE", false, "Fee must be a whole rupiah value.", "Leave fee at 0 for credits.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (reference) {
      const prior = await client.query("SELECT response FROM ledger_postings WHERE reference = $1", [reference]);
      if (prior.rowCount > 0) {
        await client.query("COMMIT");
        return prior.rows[0].response;
      }
    }

    const accountResult = await client.query(
      `SELECT account_number, account_name, bank_code, bank_name, balance, status
       FROM ledger_accounts WHERE account_number = $1 FOR UPDATE`,
      [accountNumber],
    );
    if (accountResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return missing(accountNumber);
    }
    const account = accountResult.rows[0];
    if (account.status !== "ACTIVE") {
      await client.query("ROLLBACK");
      return problem(422, "ACCOUNT_INACTIVE", false, "Account is not active.", "Choose an active beneficiary account.");
    }

    const total = direction === "DEBIT" ? amount + fee : amount;
    const balance = Number(account.balance);
    if (direction === "DEBIT" && balance < total) {
      await client.query("ROLLBACK");
      return problem(
        422,
        "INSUFFICIENT_FUNDS",
        false,
        "Sandbox balance is lower than the amount plus fee.",
        "Lower the amount or reset the demo ledger.",
      );
    }

    const nextBalance = balance + (direction === "DEBIT" ? -total : total);
    await client.query("UPDATE ledger_accounts SET balance = $2 WHERE account_number = $1", [accountNumber, nextBalance]);
    const entry = {
      id: reference || `LED-${Date.now()}`,
      postedAt: new Date().toISOString(),
      type: direction,
      amount,
      fee,
      balanceAfter: nextBalance,
      description: String(posting.description || direction),
      channel: posting.channel || "INTERNAL",
      status: "SUCCESS",
      reference: reference || null,
      counterparty: posting.counterparty || null,
    };
    await client.query(
      `INSERT INTO ledger_entries
        (id, account_number, posted_at, entry_type, amount, fee, balance_after, description, channel, status, reference, counterparty)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        entry.id,
        accountNumber,
        entry.postedAt,
        entry.type,
        entry.amount,
        entry.fee,
        entry.balanceAfter,
        entry.description,
        entry.channel,
        entry.status,
        entry.reference,
        entry.counterparty,
      ],
    );
    await client.query(
      `DELETE FROM ledger_entries
       WHERE account_number = $1
         AND id NOT IN (
           SELECT id FROM ledger_entries
           WHERE account_number = $1
           ORDER BY posted_at DESC
           LIMIT 40
         )`,
      [accountNumber],
    );
    const result = {
      status: 200,
      body: {
        ...view({ ...account, balance: nextBalance }),
        entry,
      },
    };
    if (reference) {
      await client.query("INSERT INTO ledger_postings (reference, response) VALUES ($1, $2::jsonb)", [reference, JSON.stringify(result)]);
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function view(account) {
  return {
    accountNumber: account.account_number,
    accountName: account.account_name,
    bankCode: account.bank_code,
    bankName: account.bank_name,
    currency: "IDR",
    balance: Number(account.balance),
    status: account.status,
  };
}

function entryView(row) {
  return {
    id: row.id,
    postedAt: new Date(row.posted_at).toISOString(),
    type: row.entry_type,
    amount: Number(row.amount),
    fee: Number(row.fee),
    balanceAfter: Number(row.balance_after),
    description: row.description,
    channel: row.channel,
    status: row.status,
    reference: row.reference,
    counterparty: row.counterparty,
  };
}

async function waitForDatabase(pool) {
  let lastCode = "unknown";
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (error) {
      lastCode = error.code || error.name || "error";
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw new Error(`database unavailable (${lastCode})`);
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function missing(accountNumber) {
  return problem(
    404,
    "ACCOUNT_NOT_FOUND",
    false,
    `No sandbox account uses ${accountNumber}.`,
    "Pick one of the sample beneficiaries in the transfer screen.",
  );
}

function problem(status, error, retryable, message, suggestion) {
  return { status, body: { error, message, status, retryable, suggestion } };
}
