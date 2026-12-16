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

export function createStore() {
  let accounts = seedAccounts();
  const postedRefs = new Map();
  let chain = Promise.resolve();

  function seedAccounts() {
    const opening = new Map();
    const now = Date.now();
    for (const entry of DIRECTORY) {
      opening.set(entry.accountNumber, {
        ...entry,
        statement: entry.accountNumber === DEMO_ACCOUNT ? seedStatement(now) : [],
      });
    }
    return opening;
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

  function withLock(work) {
    const run = chain.then(work, work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  }

  function view(account) {
    return {
      accountNumber: account.accountNumber,
      accountName: account.accountName,
      bankCode: account.bankCode,
      bankName: account.bankName,
      currency: "IDR",
      balance: account.balance,
      status: account.status,
    };
  }

  return {
    reset() {
      return withLock(async () => {
        accounts = seedAccounts();
        postedRefs.clear();
        return { reset: true, accounts: accounts.size };
      });
    },

    getBalance(accountNumber) {
      return withLock(async () => {
        const account = accounts.get(accountNumber);
        if (!account) return missing(accountNumber);
        return { status: 200, body: view(account) };
      });
    },

    getStatement(accountNumber) {
      return withLock(async () => {
        const account = accounts.get(accountNumber);
        if (!account) return missing(accountNumber);
        return {
          status: 200,
          body: {
            accountNumber: account.accountNumber,
            currency: "IDR",
            entries: account.statement.slice(0, 40),
          },
        };
      });
    },

    mutate(posting) {
      return withLock(async () => applyMutation(posting));
    },
  };

  function applyMutation(posting) {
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

    if (reference && postedRefs.has(reference)) {
      return postedRefs.get(reference);
    }

    const account = accounts.get(accountNumber);
    if (!account) return missing(accountNumber);
    if (account.status !== "ACTIVE") {
      return problem(422, "ACCOUNT_INACTIVE", false, "Account is not active.", "Choose an active beneficiary account.");
    }

    const total = direction === "DEBIT" ? amount + fee : amount;
    if (direction === "DEBIT" && account.balance < total) {
      return problem(
        422,
        "INSUFFICIENT_FUNDS",
        false,
        "Sandbox balance is lower than the amount plus fee.",
        "Lower the amount or reset the demo ledger.",
      );
    }

    account.balance += direction === "DEBIT" ? -total : total;
    const entry = {
      id: reference || `LED-${Date.now()}`,
      postedAt: new Date().toISOString(),
      type: direction,
      amount,
      fee,
      balanceAfter: account.balance,
      description: String(posting.description || direction),
      channel: posting.channel || "INTERNAL",
      status: "SUCCESS",
      reference: reference || null,
      counterparty: posting.counterparty || null,
    };
    account.statement.unshift(entry);
    account.statement = account.statement.slice(0, 40);

    const result = {
      status: 200,
      body: {
        ...view(account),
        entry,
      },
    };
    if (reference) postedRefs.set(reference, result);
    return result;
  }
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
