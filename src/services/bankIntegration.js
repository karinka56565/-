const { getDb, saveDb } = require('../db');

// Демонстрационная "интеграция" с банками:
// структура кода построена так, чтобы вместо заглушек можно было
// подставить реальные HTTP‑запросы к API Сбербанка, Т‑Банка и т.д.

function mapDemoTransactions(provider) {
  const today = new Date().toISOString().slice(0, 10);

  if (provider === 'tinkoff') {
    return [
      {
        type: 'expense',
        category: 'Питание',
        amount: -750.5,
        date: today,
        description: 'Кафе (Т-Банк)'
      },
      {
        type: 'expense',
        category: 'Подписки',
        amount: -399,
        date: today,
        description: 'Онлайн‑кинотеатр (Т-Банк)'
      }
    ];
  }

  if (provider === 'vtb') {
    return [
      {
        type: 'expense',
        category: 'Жильё',
        amount: -8500,
        date: today,
        description: 'Коммунальные платежи (ВТБ)'
      },
      {
        type: 'expense',
        category: 'Транспорт',
        amount: -2100,
        date: today,
        description: 'Проездной (ВТБ)'
      }
    ];
  }

  if (provider === 'alfa') {
    return [
      {
        type: 'income',
        category: 'Другое',
        amount: 3200,
        date: today,
        description: 'Кэшбэк за покупки (Альфа‑Банк)'
      },
      {
        type: 'expense',
        category: 'Развлечения',
        amount: -1600,
        date: today,
        description: 'Кино и развлечения (Альфа‑Банк)'
      }
    ];
  }

  if (provider === 'raif') {
    return [
      {
        type: 'income',
        category: 'Другое',
        amount: 1500,
        date: today,
        description: 'Проценты на остаток (Райффайзен)'
      },
      {
        type: 'expense',
        category: 'Питание',
        amount: -900,
        date: today,
        description: 'Супермаркет (Райффайзен)'
      }
    ];
  }

  // По умолчанию считаем, что это "Сбербанк"
  return [
    {
      type: 'income',
      category: 'Зарплата',
      amount: 55000,
      date: today,
      description: 'Зачисление зарплаты (Сбербанк)'
    },
    {
      type: 'expense',
      category: 'Транспорт',
      amount: -1200,
      date: today,
      description: 'Такси (Сбербанк)'
    }
  ];
}

async function importBankTransactions(userId, provider) {
  const db = getDb();

  // Здесь в реальном проекте вместо mapDemoTransactions
  // выполнялся бы HTTP‑запрос к внешнему API банка,
  // авторизация по токену и разбор ответа.
  const externalTransactions = mapDemoTransactions(provider);

  const insertTx = db.prepare(
    `INSERT INTO transactions (user_id, type, category, amount, date, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );

  externalTransactions.forEach((tx) => {
    insertTx.run([
      userId,
      tx.type,
      tx.category,
      tx.amount,
      tx.date,
      tx.description || null
    ]);
  });

  insertTx.free();
  saveDb();

  return externalTransactions.length;
}

module.exports = {
  importBankTransactions
};

