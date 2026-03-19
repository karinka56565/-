document.addEventListener('DOMContentLoaded', () => {
  const registerForm = document.getElementById('register-form');
  const loginForm = document.getElementById('login-form');
  const transactionForm = document.getElementById('transaction-form');
  const deleteForms = document.querySelectorAll('.js-delete-transaction');
  const filtersForm = document.querySelector('.filters');

  if (registerForm) {
    registerForm.addEventListener('submit', (e) => {
      const email = registerForm.email.value.trim();
      const password = registerForm.password.value.trim();
      const confirm = registerForm.passwordConfirm.value.trim();

      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(email)) {
        alert('Введите корректный e-mail.');
        e.preventDefault();
        return;
      }

      if (password.length < 6) {
        alert('Пароль должен содержать не менее 6 символов.');
        e.preventDefault();
        return;
      }
      if (!/[!@#$%^&*()[\]{}\-_=+;:'",.<>/?\\|`~]/.test(password)) {
        alert('Пароль должен содержать хотя бы один специальный символ.');
        e.preventDefault();
        return;
      }
      if (password !== confirm) {
        alert('Пароли не совпадают.');
        e.preventDefault();
      }
    });
  }

  if (loginForm) {
    loginForm.addEventListener('submit', (e) => {
      const email = loginForm.email.value.trim();
      const password = loginForm.password.value.trim();

      if (!email || !password) {
        alert('Введите e-mail и пароль.');
        e.preventDefault();
        return;
      }

      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailPattern.test(email)) {
        alert('Введите корректный e-mail.');
        e.preventDefault();
      }
    });
  }

  if (transactionForm) {
    transactionForm.addEventListener('submit', (e) => {
      const amount = parseFloat(transactionForm.amount.value.replace(',', '.'));
      const category = transactionForm.category.value;
      const date = transactionForm.date.value;

      if (!category || !date || Number.isNaN(amount) || amount <= 0) {
        alert('Проверьте корректность суммы, категории и даты.');
        e.preventDefault();
        return;
      }
      if (amount > 999999) {
        alert('Сумма не должна превышать 999 999 (максимум 6 цифр).');
        e.preventDefault();
      }
    });
  }

  if (deleteForms.length) {
    deleteForms.forEach((form) => {
      form.addEventListener('submit', (e) => {
        const ok = window.confirm('Вы действительно хотите удалить эту операцию?');
        if (!ok) {
          e.preventDefault();
        }
      });
    });
  }

  if (filtersForm) {
    filtersForm.addEventListener('change', () => {
      filtersForm.submit();
    });
  }

  const statsFiltersForm = document.querySelector('.stats-filters');
  if (statsFiltersForm) {
    statsFiltersForm.addEventListener('change', () => {
      statsFiltersForm.submit();
    });
  }

  document.querySelectorAll('.stats-bars').forEach((container) => {
    const max = parseFloat(container.getAttribute('data-max')) || 1;
    container.querySelectorAll('.stats-bar').forEach((bar) => {
    const val = parseFloat(bar.getAttribute('data-value')) || 0;
    const pct = max > 0 ? Math.max(8, (val / max) * 100) : 0;
    bar.style.width = pct + '%';
    });
  });

  const deleteAllForm = document.querySelector('.js-delete-all');
  if (deleteAllForm) {
    deleteAllForm.addEventListener('submit', (e) => {
      const ok = window.confirm('Удалить всю историю операций? Это действие нельзя отменить.');
      if (!ok) {
        e.preventDefault();
      }
    });
  }

  document.querySelectorAll('.js-delete-limit').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (!window.confirm('Удалить текущий лимит трат?')) {
        e.preventDefault();
      }
    });
  });

  document.querySelectorAll('.js-delete-feedback').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (!window.confirm('Удалить ваш отзыв?')) {
        e.preventDefault();
      }
    });
  });

  const autoTextareas = document.querySelectorAll('textarea.auto-expand');
  if (autoTextareas.length) {
    autoTextareas.forEach((el) => {
      const autoExpand = () => {
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 200) + 'px';
      };
      el.addEventListener('input', autoExpand);
      autoExpand();
    });
  }

  document.querySelectorAll('.goal-progress-wrap').forEach((wrap) => {
    const pct = parseFloat(wrap.getAttribute('data-pct')) || 0;
    const bar = wrap.querySelector('.goal-progress-bar');
    if (bar) bar.style.width = pct + '%';
  });

  document.querySelectorAll('.js-disconnect-service').forEach((btn) => {
    btn.addEventListener('click', () => {
      const provider = btn.getAttribute('data-provider');
      if (!provider) return;
      if (!window.confirm('Отключить этот сервис? Данные из него больше не будут подтягиваться.')) return;
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = '/integrations/disconnect';
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'provider';
      input.value = provider;
      form.appendChild(input);
      document.body.appendChild(form);
      form.submit();
    });
  });

  const dashboardTabs = document.querySelectorAll('.dashboard-tab');
  const dashboardPanels = document.querySelectorAll('.dashboard-panel');
  if (dashboardTabs.length && dashboardPanels.length) {
    dashboardTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const id = tab.getAttribute('data-tab');
        dashboardTabs.forEach((t) => {
          t.classList.toggle('is-active', t === tab);
          t.setAttribute('aria-selected', t === tab ? 'true' : 'false');
        });
        dashboardPanels.forEach((p) => {
          const panelId = p.id;
          const match = panelId === 'panel-' + id;
          p.classList.toggle('is-active', match);
        });
      });
    });
  }
});

