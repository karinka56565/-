const path = require('path');
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const expressLayouts = require('express-ejs-layouts');

const { initDb, getDb, saveDb } = require('./src/db');
const { ensureAuth } = require('./src/middleware/auth');
const { importBankTransactions } = require('./src/services/bankIntegration');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'src', 'views'));
app.set('layout', 'layout');
app.use(expressLayouts);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    secret: 'very-secret-key-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 }
  })
);

app.use((req, res, next) => {
  res.locals.currentUser = req.session.user || null;
  next();
});

app.get('/', (req, res) => {
  const db = getDb();
  const reviews = [];

  const stmt = db.prepare(
    `SELECT f.text, f.created_at, u.name
     FROM feedback f
     JOIN users u ON f.user_id = u.id
     ORDER BY f.created_at DESC
     LIMIT 5`
  );

  while (stmt.step()) {
    reviews.push(stmt.getAsObject());
  }
  stmt.free();

  res.render('index', { title: 'Мои финансы', reviews });
});

app.get('/agreement', (req, res) => {
  res.render('agreement', { title: 'Пользовательское соглашение' });
});

app.get('/register', (req, res) => {
  res.render('auth/register', { title: 'Регистрация', errors: [], formData: {} });
});

app.post('/register', async (req, res) => {
  const { name, email, password, passwordConfirm } = req.body;
  const errors = [];

  if (!name || !email || !password || !passwordConfirm) {
    errors.push('Все поля обязательны для заполнения.');
  }
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (email && !emailPattern.test(email)) {
    errors.push('Введите корректный e-mail.');
  }
  if (password && password.length < 6) {
    errors.push('Пароль должен содержать не менее 6 символов.');
  }
  if (password && !/[!@#$%^&*()[\]{}\-_=+;:'",.<>/?\\|`~]/.test(password)) {
    errors.push('Пароль должен содержать хотя бы один специальный символ.');
  }
  if (password !== passwordConfirm) {
    errors.push('Пароли не совпадают.');
  }

  const db = getDb();
  let existing = null;
  const checkStmt = db.prepare('SELECT id FROM users WHERE email = ?');
  checkStmt.bind([email]);
  if (checkStmt.step()) {
    existing = checkStmt.getAsObject();
  }
  checkStmt.free();

  if (existing) {
    errors.push('Пользователь с таким e-mail уже зарегистрирован.');
  }

  if (errors.length > 0) {
    return res.status(400).render('auth/register', {
      title: 'Регистрация',
      errors,
      formData: { name, email }
    });
  }

  const hash = await bcrypt.hash(password, 10);
  const insertStmt = db.prepare(
    'INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)'
  );
  insertStmt.run([name, email, hash]);
  insertStmt.free();

  const idResult = db.exec('SELECT last_insert_rowid() AS id');
  const newId = idResult[0]?.values[0]?.[0];

  saveDb();

  req.session.user = { id: newId, name, email };
  res.redirect('/dashboard');
});

app.get('/login', (req, res) => {
  res.render('auth/login', { title: 'Вход', errors: [], formData: {} });
});

app.post('/login', async (req, res) => {
  const { email, password } = req.body;
  const errors = [];

  if (!email || !password) {
    errors.push('Введите e-mail и пароль.');
  }
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (email && !emailPattern.test(email)) {
    errors.push('Введите корректный e-mail.');
  }

  const db = getDb();
  let user = null;
  const stmt = db.prepare('SELECT * FROM users WHERE email = ?');
  stmt.bind([email]);
  if (stmt.step()) {
    user = stmt.getAsObject();
  }
  stmt.free();
  if (!user) {
    errors.push('Неверный e-mail или пароль.');
  }

  if (user && !(await bcrypt.compare(password, user.password_hash))) {
    errors.push('Неверный e-mail или пароль.');
  }

  if (errors.length > 0) {
    return res.status(400).render('auth/login', {
      title: 'Вход',
      errors,
      formData: { email }
    });
  }

  req.session.user = { id: user.id, name: user.name, email: user.email };
  res.redirect('/dashboard');
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

function getDateRangeForPeriod(period) {
  const now = new Date();
  const toDate = now.toISOString().slice(0, 10);
  let fromDate;
  if (period === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 7);
    fromDate = d.toISOString().slice(0, 10);
  } else if (period === 'month') {
    const d = new Date(now.getFullYear(), now.getMonth(), 1);
    fromDate = d.toISOString().slice(0, 10);
  } else if (period === 'year') {
    fromDate = `${now.getFullYear()}-01-01`;
  } else {
    fromDate = '1970-01-01';
  }
  return { fromDate, toDate };
}

app.get('/dashboard', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const { type, sort, from, to, period, statsType, tab } = req.query;

  const db = getDb();

  // Базовый фильтр по пользователю
  let where = 'WHERE t.user_id = ?';
  const params = [userId];

  // Фильтр по типу операции (доход/расход)
  if (type === 'income') {
    where += ' AND t.amount > 0';
  } else if (type === 'expense') {
    where += ' AND t.amount < 0';
  }

  // Фильтр по диапазону дат
  if (from) {
    where += ' AND t.date >= ?';
    params.push(from);
  }

  if (to) {
    where += ' AND t.date <= ?';
    params.push(to);
  }

  // Сортировка
  let orderBy = 'ORDER BY t.date DESC, t.created_at DESC';
  if (sort === 'date_asc') {
    orderBy = 'ORDER BY t.date ASC, t.created_at ASC';
  } else if (sort === 'amount_desc') {
    orderBy = 'ORDER BY t.amount DESC, t.date DESC';
  } else if (sort === 'amount_asc') {
    orderBy = 'ORDER BY t.amount ASC, t.date ASC';
  }

  const expenses = [];
  const expStmt = db.prepare(
    `SELECT t.id,
            t.amount,
            t.category,
            t.description,
            t.date
     FROM transactions t
     ${where}
     ${orderBy}`
  );
  expStmt.bind(params);
  while (expStmt.step()) {
    expenses.push(expStmt.getAsObject());
  }
  expStmt.free();

  // Сводка всегда считается по всем операциям пользователя
  let summary = { total_expenses: 0, total_income: 0 };
  const sumStmt = db.prepare(
    `SELECT 
       COALESCE(SUM(CASE WHEN amount < 0 THEN amount END), 0) AS total_expenses,
       COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) AS total_income
     FROM transactions
     WHERE user_id = ?`
  );
  sumStmt.bind([userId]);
  if (sumStmt.step()) {
    summary = sumStmt.getAsObject();
  }
  sumStmt.free();

  // Лимит трат пользователя
  let limit = null;
  const limitStmt = db.prepare(
    `SELECT limit_amount
     FROM limits
     WHERE user_id = ?`
  );
  limitStmt.bind([userId]);
  if (limitStmt.step()) {
    limit = limitStmt.getAsObject().limit_amount;
  }
  limitStmt.free();

  // Период для статистики (неделя / месяц / год)
  const periodKey = period === 'week' || period === 'month' || period === 'year' ? period : 'month';
  const { fromDate: statsFrom, toDate: statsTo } = getDateRangeForPeriod(periodKey);
  const showIncome = statsType === 'income';

  // Сводка за выбранный период
  let periodSummary = { total_income: 0, total_expenses: 0 };
  const periodSumStmt = db.prepare(
    `SELECT 
       COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) AS total_income,
       COALESCE(SUM(CASE WHEN amount < 0 THEN amount END), 0) AS total_expenses
     FROM transactions
     WHERE user_id = ? AND date >= ? AND date <= ?`
  );
  periodSumStmt.bind([userId, statsFrom, statsTo]);
  if (periodSumStmt.step()) {
    periodSummary = periodSumStmt.getAsObject();
  }
  periodSumStmt.free();

  // Статистика по категориям за период (доходы или расходы)
  const categoryStats = [];
  const statsStmt = db.prepare(
    showIncome
      ? `SELECT category, SUM(amount) AS total
         FROM transactions
         WHERE user_id = ? AND amount > 0 AND date >= ? AND date <= ?
         GROUP BY category
         HAVING total IS NOT NULL AND total <> 0
         ORDER BY total DESC`
      : `SELECT category, ABS(SUM(amount)) AS total
         FROM transactions
         WHERE user_id = ? AND amount < 0 AND date >= ? AND date <= ?
         GROUP BY category
         HAVING total IS NOT NULL
         ORDER BY total DESC`
  );
  statsStmt.bind([userId, statsFrom, statsTo]);
  while (statsStmt.step()) {
    categoryStats.push(statsStmt.getAsObject());
  }
  statsStmt.free();

  // Все отзывы пользователя
  const feedbacks = [];
  const fbStmt = db.prepare(
    `SELECT id, text, created_at
     FROM feedback
     WHERE user_id = ?
     ORDER BY created_at DESC`
  );
  fbStmt.bind([userId]);
  while (fbStmt.step()) {
    feedbacks.push(fbStmt.getAsObject());
  }
  fbStmt.free();

  // Цели планирования
  const goals = [];
  const goalsStmt = db.prepare(
    `SELECT id, name, target_amount, current_amount
     FROM goals
     WHERE user_id = ?
     ORDER BY created_at DESC`
  );
  goalsStmt.bind([userId]);
  while (goalsStmt.step()) {
    goals.push(goalsStmt.getAsObject());
  }
  goalsStmt.free();

  // Подключённые финансовые сервисы
  const connectedProviders = new Set();
  const integrationsStmt = db.prepare(
    `SELECT provider
     FROM integrations
     WHERE user_id = ?`
  );
  integrationsStmt.bind([userId]);
  while (integrationsStmt.step()) {
    const row = integrationsStmt.getAsObject();
    if (row.provider) {
      connectedProviders.add(row.provider);
    }
  }
  integrationsStmt.free();

  const services = AVAILABLE_SERVICES.map((svc) => ({
    id: svc.id,
    name: svc.name,
    connected: connectedProviders.has(svc.id)
  }));

  res.render('dashboard', {
    title: 'Мои расходы',
    expenses,
    summary,
    limit,
    categoryStats,
    periodSummary,
    period: periodKey,
    statsType: showIncome ? 'income' : 'expense',
    statsFrom: statsFrom,
    statsTo: statsTo,
    feedbacks,
    goals,
    services,
    activeTab: tab === 'stats' || tab === 'planning' || tab === 'feedback' ? tab : 'operations',
    filter: {
      type: type || 'all',
      sort: sort || 'date_desc',
      from: from || '',
      to: to || ''
    }
  });
});

const CURRENCY_RATES = { RUB: 1, USD: 100, EUR: 110, CNY: 14 };

const AVAILABLE_SERVICES = [
  { id: 'sber', name: 'Сбербанк' },
  { id: 'tinkoff', name: 'Т‑Банк' },
  { id: 'vtb', name: 'ВТБ' },
  { id: 'alfa', name: 'Альфа‑Банк' },
  { id: 'raif', name: 'Райффайзен' }
];

const SERVICE_IDS = new Set(AVAILABLE_SERVICES.map((s) => s.id));

app.post('/transactions', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const { type, category, amount, date, description, currency } = req.body;
  const errors = [];

  const parsedAmount = parseFloat(amount.replace(',', '.'));
  const rate = CURRENCY_RATES[currency] || 1;
  const amountRub = parsedAmount * rate;

  if (!type || !category || !amount || !date) {
    errors.push('Заполните все обязательные поля.');
  }

  if (Number.isNaN(parsedAmount)) {
    errors.push('Сумма должна быть числом.');
  }
  if (!Number.isNaN(parsedAmount) && parsedAmount > 999999) {
    errors.push('Сумма не должна превышать 999 999.');
  }

  const finalAmount = type === 'expense' ? -Math.abs(amountRub) : Math.abs(amountRub);

  const db = getDb();

  // Проверка лимита трат, если он установлен
  if (!Number.isNaN(amountRub) && type === 'expense') {
    const limitStmt = db.prepare(
      `SELECT limit_amount
       FROM limits
       WHERE user_id = ?`
    );
    limitStmt.bind([userId]);
    let limitRow = null;
    if (limitStmt.step()) {
      limitRow = limitStmt.getAsObject();
    }
    limitStmt.free();

    if (limitRow && typeof limitRow.limit_amount === 'number') {
      const sumStmt = db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN amount < 0 THEN amount END), 0) AS total_expenses
         FROM transactions
         WHERE user_id = ?`
      );
      sumStmt.bind([userId]);
      let totalRow = { total_expenses: 0 };
      if (sumStmt.step()) {
        totalRow = sumStmt.getAsObject();
      }
      sumStmt.free();

      const currentExpensesAbs = Math.abs(totalRow.total_expenses || 0);
      const newExpenseAbs = Math.abs(amountRub);

      if (currentExpensesAbs + newExpenseAbs > limitRow.limit_amount) {
        errors.push('Превышен установленный лимит трат. Уменьшите сумму или увеличьте лимит.');
      }
    }
  }

  if (errors.length > 0) {
    const expenses = [];
    const expStmt = db.prepare(
      `SELECT t.id,
              t.amount,
              t.category,
              t.description,
              t.date
       FROM transactions t
       WHERE t.user_id = ?
       ORDER BY t.date DESC, t.created_at DESC`
    );
    expStmt.bind([userId]);
    while (expStmt.step()) {
      expenses.push(expStmt.getAsObject());
    }
    expStmt.free();

    let summary = { total_expenses: 0, total_income: 0 };
    const sumStmt = db.prepare(
      `SELECT 
         COALESCE(SUM(CASE WHEN amount < 0 THEN amount END), 0) AS total_expenses,
         COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) AS total_income
       FROM transactions
       WHERE user_id = ?`
    );
    sumStmt.bind([userId]);
    if (sumStmt.step()) {
      summary = sumStmt.getAsObject();
    }
    sumStmt.free();

    // Лимит
    let limit = null;
    const limitStmt2 = db.prepare('SELECT limit_amount FROM limits WHERE user_id = ?');
    limitStmt2.bind([userId]);
    if (limitStmt2.step()) {
      limit = limitStmt2.getAsObject().limit_amount;
    }
    limitStmt2.free();

    // Подключённые сервисы
    const connectedProviders = new Set();
    const intStmt = db.prepare('SELECT provider FROM integrations WHERE user_id = ?');
    intStmt.bind([userId]);
    while (intStmt.step()) {
      const row = intStmt.getAsObject();
      if (row.provider) connectedProviders.add(row.provider);
    }
    intStmt.free();
    const services = AVAILABLE_SERVICES.map((svc) => ({
      id: svc.id,
      name: svc.name,
      connected: connectedProviders.has(svc.id)
    }));

    // Цели
    const goals = [];
    const goalsStmt = db.prepare(
      'SELECT id, name, target_amount, current_amount FROM goals WHERE user_id = ? ORDER BY created_at DESC'
    );
    goalsStmt.bind([userId]);
    while (goalsStmt.step()) {
      goals.push(goalsStmt.getAsObject());
    }
    goalsStmt.free();

    // Отзывы
    const feedbacks = [];
    const fbStmt = db.prepare(
      'SELECT id, text, created_at FROM feedback WHERE user_id = ? ORDER BY created_at DESC'
    );
    fbStmt.bind([userId]);
    while (fbStmt.step()) {
      feedbacks.push(fbStmt.getAsObject());
    }
    fbStmt.free();

    return res.status(400).render('dashboard', {
      title: 'Мои расходы',
      expenses,
      summary,
      limit,
      formErrors: errors,
      filter: {
        type: 'all',
        sort: 'date_desc',
        from: '',
        to: ''
      },
      categoryStats: [],
      periodSummary: { total_income: 0, total_expenses: 0 },
      period: 'month',
      statsType: 'expense',
      statsFrom: '',
      statsTo: '',
      feedbacks,
      goals,
      services,
      activeTab: 'operations'
    });
  }

  const insertTx = db.prepare(
    `INSERT INTO transactions (user_id, type, category, amount, date, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`
  );
  insertTx.run([userId, type, category, finalAmount, date, description || null]);
  insertTx.free();

  saveDb();

  res.redirect('/dashboard');
});

app.post('/integrations/connect', ensureAuth, async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const provider = (req.body.provider || '').trim();

    if (!provider || !SERVICE_IDS.has(provider)) {
      return res.redirect('/dashboard');
    }

    const db = getDb();

    // Проверяем, не подключён ли уже сервис
    const checkStmt = db.prepare(
      `SELECT 1
       FROM integrations
       WHERE user_id = ? AND provider = ?
       LIMIT 1`
    );
    checkStmt.bind([userId, provider]);
    const alreadyConnected = checkStmt.step();
    checkStmt.free();

    if (!alreadyConnected) {
      const insertStmt = db.prepare(
        `INSERT INTO integrations (user_id, provider, created_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)`
      );
      insertStmt.run([userId, provider]);
      insertStmt.free();

      await importBankTransactions(userId, provider);
      saveDb();
    }

    res.redirect('/dashboard');
  } catch (e) {
    next(e);
  }
});

app.post('/integrations/disconnect', ensureAuth, (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const provider = (req.body.provider || '').trim();

    if (!provider || !SERVICE_IDS.has(provider)) {
      return res.redirect('/dashboard');
    }

    const db = getDb();
    const deleteStmt = db.prepare(
      `DELETE FROM integrations WHERE user_id = ? AND provider = ?`
    );
    deleteStmt.run([userId, provider]);
    deleteStmt.free();
    saveDb();

    res.redirect('/dashboard');
  } catch (e) {
    next(e);
  }
});

app.post('/transactions/:id/delete', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const id = parseInt(req.params.id, 10);

  if (!Number.isNaN(id)) {
    const db = getDb();
    const delStmt = db.prepare('DELETE FROM transactions WHERE id = ? AND user_id = ?');
    delStmt.run([id, userId]);
    delStmt.free();
    saveDb();
  }

  res.redirect('/dashboard');
});

app.post('/transactions/delete-all', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const db = getDb();
  const delStmt = db.prepare('DELETE FROM transactions WHERE user_id = ?');
  delStmt.run([userId]);
  delStmt.free();
  saveDb();
  res.redirect('/dashboard');
});

app.post('/limit', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const { limitAmount } = req.body;

  const parsed = parseFloat(String(limitAmount).replace(',', '.'));
  if (Number.isNaN(parsed) || parsed < 0) {
    return res.redirect('/dashboard');
  }

  const db = getDb();

  // Если пользователь указал 0, считаем, что лимит нужно удалить
  if (parsed === 0) {
    const delStmt = db.prepare('DELETE FROM limits WHERE user_id = ?');
    delStmt.run([userId]);
    delStmt.free();
    saveDb();
    return res.redirect('/dashboard');
  }

  const existsStmt = db.prepare('SELECT user_id FROM limits WHERE user_id = ?');
  existsStmt.bind([userId]);
  let exists = false;
  if (existsStmt.step()) {
    exists = true;
  }
  existsStmt.free();

  if (exists) {
    const updStmt = db.prepare('UPDATE limits SET limit_amount = ?, created_at = CURRENT_TIMESTAMP WHERE user_id = ?');
    updStmt.run([parsed, userId]);
    updStmt.free();
  } else {
    const insStmt = db.prepare(
      'INSERT INTO limits (user_id, limit_amount, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
    );
    insStmt.run([userId, parsed]);
    insStmt.free();
  }

  saveDb();
  res.redirect('/dashboard');
});

app.post('/limit/delete', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const db = getDb();

  const delStmt = db.prepare('DELETE FROM limits WHERE user_id = ?');
  delStmt.run([userId]);
  delStmt.free();
  saveDb();

  res.redirect('/dashboard');
});

app.post('/feedback', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const { text } = req.body;
  const cleaned = (text || '').trim();

  if (!cleaned) {
    return res.redirect('/dashboard?tab=feedback');
  }

  const db = getDb();
  const stmt = db.prepare(
    'INSERT INTO feedback (user_id, text, created_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  );
  stmt.run([userId, cleaned]);
  stmt.free();
  saveDb();

  res.redirect('/dashboard?tab=feedback');
});

app.post('/feedback/:id/delete', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const id = parseInt(req.params.id, 10);

  if (!Number.isNaN(id)) {
    const db = getDb();
    const delStmt = db.prepare('DELETE FROM feedback WHERE id = ? AND user_id = ?');
    delStmt.run([id, userId]);
    delStmt.free();
    saveDb();
  }

  res.redirect('/dashboard?tab=feedback');
});

app.post('/goals', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const { name, targetAmount } = req.body;
  const nameClean = (name || '').trim();
  const target = parseFloat(String(targetAmount).replace(',', '.'));

  if (!nameClean || Number.isNaN(target) || target <= 0) {
    return res.redirect('/dashboard');
  }

  const db = getDb();
  const stmt = db.prepare(
    'INSERT INTO goals (user_id, name, target_amount, current_amount, created_at) VALUES (?, ?, ?, 0, CURRENT_TIMESTAMP)'
  );
  stmt.run([userId, nameClean, target]);
  stmt.free();
  saveDb();
  res.redirect('/dashboard');
});

app.post('/goals/:id/deposit', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const id = parseInt(req.params.id, 10);
  const { amount } = req.body;
  const add = parseFloat(String(amount).replace(',', '.'));

  if (Number.isNaN(id) || Number.isNaN(add) || add <= 0) {
    return res.redirect('/dashboard');
  }

  const db = getDb();
  const stmt = db.prepare(
    'UPDATE goals SET current_amount = current_amount + ? WHERE id = ? AND user_id = ?'
  );
  stmt.run([add, id, userId]);
  stmt.free();
  saveDb();
  res.redirect('/dashboard');
});

app.post('/goals/:id/delete', ensureAuth, (req, res) => {
  const userId = req.session.user.id;
  const id = parseInt(req.params.id, 10);

  if (!Number.isNaN(id)) {
    const db = getDb();
    const stmt = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?');
    stmt.run([id, userId]);
    stmt.free();
    saveDb();
  }
  res.redirect('/dashboard');
});

app.post('/integrations/import', ensureAuth, async (req, res, next) => {
  try {
    const userId = req.session.user.id;
    const provider = req.body.provider || 'sber';

    await importBankTransactions(userId, provider);

    res.redirect('/dashboard');
  } catch (e) {
    next(e);
  }
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Внутренняя ошибка сервера');
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server is running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database', err);
    process.exit(1);
  });

