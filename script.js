/* ── Constants & state ────────────────────────────────────────── */

const STORAGE_KEY  = 'budget_transactions';
const CHART_COLORS = ['#3b82d4', '#2da44e', '#cf222e', '#f59e0b', '#7c5cd8', '#57606a'];

let transactions   = [];
let activeChartType = 'bar';

/* ── DOM references (cached once) ────────────────────────────── */

const form      = document.getElementById('transaction-form');
const txList    = document.getElementById('transaction-list');
const elBalance = document.getElementById('balance');
const elIncome  = document.getElementById('total-income');
const elExpenses= document.getElementById('total-expenses');
const formError = document.getElementById('form-error');

/* ── Storage ──────────────────────────────────────────────────── */

/** Load transactions from localStorage into the array. */
function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    transactions = raw ? JSON.parse(raw) : [];
  } catch (e) {
    transactions = [];
  }
}

/** Persist the current array to localStorage. */
function saveToStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
  } catch (e) { /* unavailable on file:// or private mode */ }
}

/* ── Data ─────────────────────────────────────────────────────── */

/**
 * Return { income, expenses, balance } by summing the transactions array.
 * amount is coerced to a number in case it was stored as a string.
 */
function calculateTotals() {
  const income = transactions.reduce((sum, tx) =>
    tx.type === 'income' ? sum + parseFloat(tx.amount) : sum, 0);
  const expenses = transactions.reduce((sum, tx) =>
    tx.type !== 'income' ? sum + parseFloat(tx.amount) : sum, 0);
  return { income, expenses, balance: income - expenses };
}

/** Build a { categories, totals, grandTotal } object for expense transactions only. */
function getExpenseTotals() {
  const totals = {};
  transactions.forEach(tx => {
    if (tx.type !== 'expense') return;
    totals[tx.category] = (totals[tx.category] || 0) + parseFloat(tx.amount);
  });
  const categories = Object.keys(totals);
  const grandTotal = categories.reduce((s, c) => s + totals[c], 0);
  return { categories, totals, grandTotal };
}

/** Push a new transaction object, save and re-render. */
function addTransaction(description, amount, category, type, date) {
  transactions.push({ id: Date.now().toString(), description, amount, category, type, date });
  saveToStorage();
  render();
}

/** Remove the transaction with the given id, save and re-render. */
function deleteTransaction(id) {
  transactions = transactions.filter(tx => tx.id !== id);
  saveToStorage();
  render();
}

/* ── Rendering ────────────────────────────────────────────────── */

/** Write the three totals into the summary cards. */
function renderSummary() {
  const { income, expenses, balance } = calculateTotals();
  elIncome.textContent   = formatCurrency(income);
  elExpenses.textContent = formatCurrency(expenses);
  elBalance.textContent  = formatCurrency(balance);
  elBalance.classList.toggle('positive', balance > 0);
  elBalance.classList.toggle('negative', balance < 0);
}

/** Rebuild the transaction list from scratch, newest first. */
function renderList() {
  if (transactions.length === 0) {
    txList.innerHTML = '<li class="empty-state">No transactions yet.</li>';
    return;
  }
  txList.innerHTML = transactions
    .slice()
    .sort((a, b) => b.id - a.id)
    .map(tx => {
      const sign = tx.type === 'income' ? '+' : '-';
      return `
        <li>
          <span class="tx-description">
            ${escapeHtml(tx.description)}
            <br><span class="tx-meta">${escapeHtml(tx.category)} &middot; ${tx.date}</span>
          </span>
          <span class="tx-amount ${tx.type}">${sign}${formatCurrency(tx.amount)}</span>
          <button class="btn-delete" aria-label="Delete transaction" data-id="${tx.id}">&#x2715;</button>
        </li>`;
    })
    .join('');
}

/** Show or hide the canvas and empty message; clear the legend when hiding. */
function setChartVisible(visible) {
  document.getElementById('chart').style.display      = visible ? 'block' : 'none';
  document.getElementById('chart-empty').style.display = visible ? 'none'  : 'block';
  if (!visible) document.getElementById('chart-legend').innerHTML = '';
}

/** Draw the bar chart onto the canvas. */
function renderBarChart({ categories, totals }) {
  const canvas = document.getElementById('chart');
  const ctx    = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const PAD_TOP = 20, PAD_BOT = 50, PAD_SIDE = 20;
  const maxBarH   = H - PAD_TOP - PAD_BOT;
  const slotW     = (W - PAD_SIDE * 2) / categories.length;
  const barW      = slotW * 0.55;
  const barOffset = (slotW - barW) / 2;
  const maxValue  = Math.max(...categories.map(c => totals[c]));

  ctx.clearRect(0, 0, W, H);

  /* Baseline */
  ctx.beginPath();
  ctx.moveTo(PAD_SIDE, H - PAD_BOT);
  ctx.lineTo(W - PAD_SIDE, H - PAD_BOT);
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1;
  ctx.stroke();

  categories.forEach((cat, i) => {
    const barH = (totals[cat] / maxValue) * maxBarH;
    const x    = PAD_SIDE + i * slotW + barOffset;
    const y    = H - PAD_BOT - barH;

    ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length];
    ctx.fillRect(x, y, barW, barH);

    ctx.fillStyle = '#57606a';
    ctx.font = '11px -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cat, x + barW / 2, H - PAD_BOT + 8);

    ctx.fillStyle = '#1f2328';
    ctx.font = 'bold 11px -apple-system, Segoe UI, sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`$${totals[cat].toFixed(0)}`, x + barW / 2, y - 3);
  });

  document.getElementById('chart-legend').innerHTML = '';
}

/**
 * Draw the pie chart and build the HTML legend.
 * Slice angles: each category's sweepAngle = (categoryTotal / grandTotal) × 2π.
 * Slices are drawn consecutively starting at –π/2 (12 o'clock).
 */
function renderPieChart({ categories, totals, grandTotal }) {
  const canvas = document.getElementById('chart');
  const ctx    = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const cx = W * 0.38, cy = H / 2, r = Math.min(cx, cy) - 10;

  ctx.clearRect(0, 0, W, H);

  let angle = -Math.PI / 2;   /* start at 12 o'clock */

  categories.forEach((cat, i) => {
    const sweep = (totals[cat] / grandTotal) * 2 * Math.PI;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, angle, angle + sweep);
    ctx.closePath();
    ctx.fillStyle = CHART_COLORS[i % CHART_COLORS.length];
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    angle += sweep;
  });

  /* Legend */
  document.getElementById('chart-legend').innerHTML = categories.map((cat, i) => {
    const pct = ((totals[cat] / grandTotal) * 100).toFixed(1);
    return `
      <div class="legend-item">
        <span class="legend-swatch" style="background:${CHART_COLORS[i % CHART_COLORS.length]}"></span>
        <span>${escapeHtml(cat)} — ${formatCurrency(totals[cat])} (${pct}%)</span>
      </div>`;
  }).join('');
}

/** Gather expense data, guard the empty state, then dispatch to bar or pie. */
function renderChart() {
  const data = getExpenseTotals();
  if (data.categories.length === 0) { setChartVisible(false); return; }
  setChartVisible(true);
  activeChartType === 'pie' ? renderPieChart(data) : renderBarChart(data);
}

/** Re-render everything after any state change. */
function render() {
  renderSummary();
  renderList();
  renderChart();
}

/* ── Form handling ────────────────────────────────────────────── */

/** Validate, then add a transaction and reset the form. */
function handleFormSubmit(e) {
  e.preventDefault();
  formError.textContent = '';

  const description = document.getElementById('description').value.trim();
  const amount      = parseFloat(document.getElementById('amount').value);
  const category    = document.getElementById('category').value;
  const type        = document.getElementById('type').value;
  const date        = document.getElementById('date').value;

  if (!description)        { formError.textContent = 'Please enter a description.';              return; }
  if (isNaN(amount) || amount <= 0) { formError.textContent = 'Please enter an amount greater than 0.'; return; }
  if (!category)           { formError.textContent = 'Please select a category.';                return; }
  if (!type)               { formError.textContent = 'Please select a type (Income or Expense).';return; }
  if (!date)               { formError.textContent = 'Please select a date.';                    return; }

  addTransaction(description, amount, category, type, date);
  form.reset();
}

/* ── Utilities ────────────────────────────────────────────────── */

/** Format a number as a dollar string, e.g. 1234.5 → "$1,234.50". */
const formatCurrency = value =>
  '$' + Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Escape user text before inserting into innerHTML to prevent XSS. */
const escapeHtml = str =>
  String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* ── Init ─────────────────────────────────────────────────────── */

/** Load data, render, then attach all event listeners. */
function init() {
  loadFromStorage();
  render();

  form.addEventListener('submit', handleFormSubmit);

  /* Delete buttons – event delegation on the list */
  txList.addEventListener('click', e => {
    const btn = e.target.closest('.btn-delete');
    if (btn) deleteTransaction(btn.dataset.id);
  });

  /* Chart type toggle – one handler for both buttons */
  ['btn-bar', 'btn-pie'].forEach(id => {
    document.getElementById(id).addEventListener('click', () => {
      activeChartType = id === 'btn-pie' ? 'pie' : 'bar';
      document.getElementById('btn-bar').classList.toggle('active', activeChartType === 'bar');
      document.getElementById('btn-pie').classList.toggle('active', activeChartType === 'pie');
      document.getElementById('btn-bar').setAttribute('aria-pressed', String(activeChartType === 'bar'));
      document.getElementById('btn-pie').setAttribute('aria-pressed', String(activeChartType === 'pie'));
      renderChart();
    });
  });
}

init();
