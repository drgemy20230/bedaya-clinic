import {
  signInStaff,
  signOutStaff,
  getCurrentStaffProfile,
  postCash,
  fetchTransactions,
  getCashReviewList,
  setCashReview,
  newOperationId,
  getCairoDateString,
} from './bedayaApi.js';

const el = (id) => document.getElementById(id);

let currentProfile = null;
let currentOpId = newOperationId();

function showMsg(text, isError = false) {
  const box = el('statusBox');
  if (!box) return;
  box.textContent = text;
  box.style.color = isError ? '#b91c1c' : '#0f766e';
}

function applyProfileUI(profile) {
  currentProfile = profile || null;
  const infoEl = el('staffInfo');
  const managerPanel = el('managerPanel');

  if (!currentProfile) {
    if (infoEl) infoEl.textContent = 'غير مسجل';
    if (managerPanel) managerPanel.style.display = 'none';
    return;
  }

  const displayName = currentProfile.full_name || currentProfile.display_name || 'موظف';
  if (infoEl) infoEl.textContent = `${displayName} (${currentProfile.role})`;

  const isManager = currentProfile.role === 'manager' && currentProfile.active !== false;
  if (managerPanel) managerPanel.style.display = isManager ? 'block' : 'none';

  const dateInput = el('cashDate');
  if (dateInput) {
    const todayCairo = getCairoDateString();
    if (!dateInput.value || currentProfile.role === 'secretary') {
      dateInput.value = todayCairo;
    }
    dateInput.readOnly = currentProfile.role === 'secretary';
  }
}

async function initSession() {
  try {
    const profile = await getCurrentStaffProfile();
    applyProfileUI(profile);
    if (profile) {
      showMsg(`جلسة نشطة: ${profile.full_name} (${profile.role})`);
    }
  } catch (err) {
    applyProfileUI(null);
    showMsg(err.message, true);
  }
}

el('loginForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const email = el('email')?.value?.trim() || '';
    const password = el('password')?.value || '';
    await signInStaff(email, password);
    const profile = await getCurrentStaffProfile();
    applyProfileUI(profile);
    showMsg('تم تسجيل الدخول بنجاح.');
  } catch (err) {
    showMsg(err.message, true);
  }
});

el('logoutBtn')?.addEventListener('click', async () => {
  try {
    await signOutStaff();
    applyProfileUI(null);
    currentOpId = newOperationId();
    showMsg('تم تسجيل الخروج.');
  } catch (err) {
    showMsg(err.message, true);
  }
});

el('cashForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    if (!currentProfile) {
      throw new Error('يجب تسجيل الدخول أولاً.');
    }

    const amount = el('cashAmount')?.value;
    const description = el('cashDescription')?.value?.trim() || '';
    const direction = el('cashDirection')?.value || 'in';
    const category = el('cashCategory')?.value || 'single_session';
    const method = el('cashMethod')?.value || 'cash';
    const date = el('cashDate')?.value || getCairoDateString();
    const refInput = el('cashRef')?.value?.trim() || null;
    const patientId = el('cashPatientId')?.value?.trim() || null;
    const note = el('cashNote')?.value?.trim() || null;

    const res = await postCash({
      op: currentOpId,
      ref: refInput,
      patientId,
      date,
      direction,
      category,
      description,
      amount,
      method,
      note,
      actorRole: currentProfile.role,
    });

    currentOpId = newOperationId();
    if (el('cashAmount')) el('cashAmount').value = '';
    if (el('cashDescription')) el('cashDescription').value = '';
    if (el('cashNote')) el('cashNote').value = '';
    if (el('cashRef')) el('cashRef').value = '';

    showMsg(`تم ترحيل الحركة بنجاح — المرجع: ${res.ref}`);
    await loadRecentTransactions();
  } catch (err) {
    showMsg(err.message, true);
  }
});

async function loadRecentTransactions() {
  const out = el('transactionsOutput');
  if (!out) return;
  const rows = await fetchTransactions({ limit: 50 });
  out.textContent = JSON.stringify(rows, null, 2);
}

el('loadTxBtn')?.addEventListener('click', async () => {
  try {
    await loadRecentTransactions();
    showMsg('تم تحديث سجل الحركات.');
  } catch (err) {
    showMsg(err.message, true);
  }
});

el('loadReviewBtn')?.addEventListener('click', async () => {
  try {
    const rows = await getCashReviewList();
    if (el('reviewOutput')) {
      el('reviewOutput').textContent = JSON.stringify(rows, null, 2);
    }
    showMsg(`تم تحميل ${rows.length} سجل مراجعة.`);
  } catch (err) {
    showMsg(err.message, true);
  }
});

el('approveBtn')?.addEventListener('click', async () => {
  try {
    const txId = el('reviewTxId')?.value?.trim() || '';
    const reversed = Boolean(el('reviewReversed')?.checked);
    await setCashReview({ transactionId: txId, expectedReversed: reversed, reviewed: true });
    showMsg('تم اعتماد مراجعة القيد.');
  } catch (err) {
    showMsg(err.message, true);
  }
});

initSession();