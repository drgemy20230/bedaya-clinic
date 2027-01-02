import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://kjioqiusgrsvxfyislbt.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_YIcL9EfodRHbZSb6YErqhA_c_aIF81f';

export const CASH_REF_REGEX = /^CASH-[A-Za-z0-9_-]{1,100}$/;
export const ALLOWED_DIRECTIONS = new Set(['in', 'out']);
export const ALLOWED_CATEGORIES = new Set([
  'assessment',
  'single_session',
  'supplies',
  'expense',
  'other',
]);
export const ALLOWED_METHODS = new Set(['cash', 'instapay', 'vodafone']);
export const ALLOWED_PACKAGE_MODES = new Set(['fixed', 'flexible']);

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
  },
});

export function newOperationId() {
  return crypto.randomUUID();
}

export function newBusinessId(prefix = 'ID') {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

export function getCairoDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function normalizeCashRef(ref, fallbackSeed = '') {
  const raw = String(ref ?? '').trim();
  if (raw) return raw;
  const cleanSeed = String(fallbackSeed || '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 32);
  const stamp = Date.now().toString(36).toUpperCase();
  const suffix = cleanSeed || Math.random().toString(36).slice(2, 7).toUpperCase();
  return `CASH-${stamp}-${suffix}`.slice(0, 105);
}

export function validateAndNormalizeAmount(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error('قيمة المبلغ غير صالحة.');
  }
  if (num <= 0 || num > 1000000) {
    throw new Error('المبلغ يجب أن يكون أكبر من 0 وأقل من أو يساوي 1,000,000.');
  }
  const rounded = Math.round(num * 100) / 100;
  if (Math.abs(num - rounded) > 1e-9) {
    throw new Error('المبلغ مسموح بحد أقصى منزلتين عشريتين.');
  }
  return rounded;
}

export async function signInStaff(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email || '').trim(),
    password,
  });
  if (error) throw error;
  return data;
}

export async function signOutStaff() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function getStaffProfile(userId) {
  if (!userId) return null;
  const { data, error } = await supabase
    .schema('bedaya')
    .from('staff_profiles')
    .select('id, display_name, role, active')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function getCurrentStaffProfile() {
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  const user = authData?.user;
  if (!user) return null;

  const profile = await getStaffProfile(user.id);
  if (!profile) {
    throw new Error('الحساب غير مسجل في جدول bedaya.staff_profiles.');
  }
  if (profile.active === false) {
    throw new Error('حساب الموظف غير نشط.');
  }
  return profile;
}

export async function fetchStaffList() {
  const { data, error } = await supabase
    .schema('bedaya')
    .from('staff_profiles')
    .select('id, display_name, role, active')
    .eq('active', true)
    .order('display_name', { ascending: true });

  if (error) throw error;
  return data || [];
}

/* ==================== الخزينة والمراجعة والعكس ==================== */

export async function postCash({
  op = null,
  operationId = null,
  ref = null,
  businessRef = null,
  patientId = null,
  date = null,
  bookedOn = null,
  direction = 'in',
  category = 'single_session',
  description = '',
  amount,
  method = 'cash',
  note = null,
  actorRole = null,
}) {
  const finalOp = op || operationId || newOperationId();
  const normalizedRef = normalizeCashRef(ref ?? businessRef, finalOp);
  if (!CASH_REF_REGEX.test(normalizedRef)) {
    throw new Error('المرجع p_ref يجب أن يطابق الصيغة CASH-[A-Za-z0-9_-]{1,100}.');
  }

  const normalizedDirection = String(direction || '').trim();
  if (!ALLOWED_DIRECTIONS.has(normalizedDirection)) {
    throw new Error('اتجاه الحركة p_direction يجب أن يكون in أو out.');
  }

  const normalizedCategory = String(category || '').trim();
  if (!ALLOWED_CATEGORIES.has(normalizedCategory)) {
    throw new Error(
      'فئة الحركة p_category غير مسموحة. القيم المتاحة: assessment, single_session, supplies, expense, other.'
    );
  }

  const normalizedMethod = String(method || '').trim();
  if (!ALLOWED_METHODS.has(normalizedMethod)) {
    throw new Error('طريقة الدفع p_method غير مسموحة. القيم المتاحة: cash, instapay, vodafone.');
  }

  const normalizedAmount = validateAndNormalizeAmount(amount);
  const cairoToday = getCairoDateString();
  const normalizedDate = String(date ?? bookedOn ?? cairoToday).trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
    throw new Error('تاريخ الحركة p_date يجب أن يكون بصيغة YYYY-MM-DD.');
  }

  if (actorRole === 'secretary' && normalizedDate !== cairoToday) {
    throw new Error(`السكرتير مقيد بترحيل حركات اليوم فقط (${cairoToday} بتوقيت القاهرة).`);
  }

  const cleanDescription = String(description || '').trim();
  if (!cleanDescription) {
    throw new Error('وصف الحركة p_description مطلوب.');
  }

  const payload = {
    p_op: finalOp,
    p_ref: normalizedRef,
    p_patient: patientId || null,
    p_date: normalizedDate,
    p_direction: normalizedDirection,
    p_category: normalizedCategory,
    p_description: cleanDescription,
    p_amount: normalizedAmount,
    p_method: normalizedMethod,
    p_note: note === '' ? null : note,
  };

  const { data, error } = await supabase.schema('bedaya').rpc('post_cash', payload);
  if (error) throw error;

  return {
    operationId: finalOp,
    ref: normalizedRef,
    date: normalizedDate,
    result: data,
  };
}

export async function fetchTransactions({
  dateFrom,
  dateTo,
  direction,
  category,
  method,
  limit = 100,
} = {}) {
  let query = supabase
    .schema('bedaya')
    .from('transactions')
    .select(
      'id, legacy_id, operation_id, business_ref, patient_id, package_id, session_id, booked_on, created_at, direction, category, description, amount, method, actor_id, note, reverses_id'
    )
    .order('created_at', { ascending: false })
    .limit(limit);

  if (dateFrom) query = query.gte('booked_on', dateFrom);
  if (dateTo) query = query.lte('booked_on', dateTo);
  if (direction && ALLOWED_DIRECTIONS.has(direction)) query = query.eq('direction', direction);
  if (category && ALLOWED_CATEGORIES.has(category)) query = query.eq('category', category);
  if (method && ALLOWED_METHODS.has(method)) query = query.eq('method', method);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function getCashReviewList() {
  const { data, error } = await supabase.schema('bedaya').rpc('v131_cash_review_list');
  if (error) throw error;
  return data || [];
}

export async function setCashReview({
  transactionId,
  expectedReversed = false,
  reviewed = true,
}) {
  const txId = String(transactionId || '').trim();
  if (!txId) throw new Error('معرف الحركة p_id مطلوب لاعتماد المراجعة.');

  const { data, error } = await supabase.schema('bedaya').rpc('set_cash_review', {
    p_id: txId,
    p_expected_reversed: Boolean(expectedReversed),
    p_reviewed: Boolean(reviewed),
  });

  if (error) throw error;
  return data;
}

export async function reverseCash({ transactionId, op = null, reason = '' }) {
  const txId = String(transactionId || '').trim();
  if (!txId) throw new Error('معرف الحركة p_id مطلوب لعكس القيد.');
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) throw new Error('سبب العكس p_reason مطلوب.');
  const finalOp = op || newOperationId();

  const { data, error } = await supabase.schema('bedaya').rpc('reverse_cash', {
    p_id: txId,
    p_op: finalOp,
    p_reason: cleanReason,
  });

  if (error) throw error;
  return { operationId: finalOp, result: data };
}

export async function reversePackagePayment({ paymentId, op = null, reason = '' }) {
  const id = String(paymentId || '').trim();
  if (!id) throw new Error('معرف الدفعة p_id مطلوب لعكس دفعة الباقة.');
  const cleanReason = String(reason || '').trim();
  if (!cleanReason) throw new Error('سبب العكس p_reason مطلوب.');
  const finalOp = op || newOperationId();

  const { data, error } = await supabase.schema('bedaya').rpc('v131_reverse_package_payment', {
    p_id: id,
    p_op: finalOp,
    p_reason: cleanReason,
  });

  if (error) throw error;
  return { operationId: finalOp, result: data };
}

/* ==================== المرضى والباقات ==================== */

export async function fetchPatients({ search = '', limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('patients')
    .select('id, full_name, phone, no_phone_reason, diagnosis, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);

  const q = String(search || '').trim();
  if (q) {
    const safe = q.replace(/[%_,]/g, '');
    query = query.or(`full_name.ilike.%${safe}%,phone.ilike.%${safe}%,id.ilike.%${safe}%`);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function checkDuplicatePatients({ name = '', phone = '' } = {}) {
  const { data, error } = await supabase.schema('bedaya').rpc('v131_duplicate_candidates', {
    p_name: String(name || '').trim() || null,
    p_phone: String(phone || '').trim() || null,
  });
  if (error) throw error;
  return data || [];
}

export async function createPatient({
  id = null,
  name = '',
  phone = null,
  noPhoneReason = null,
  diagnosis = null,
  confirmDuplicate = false,
}) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('اسم المريض مطلوب.');
  const cleanPhone = String(phone || '').trim() || null;
  const cleanNoPhone = String(noPhoneReason || '').trim() || null;
  if (!cleanPhone && !cleanNoPhone) {
    throw new Error('يجب إدخال رقم الهاتف أو سبب عدم وجود هاتف.');
  }

  const finalId = String(id || '').trim() || newBusinessId('PAT');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_create_patient', {
    p_id: finalId,
    p_name: cleanName,
    p_phone: cleanPhone,
    p_no_phone_reason: cleanNoPhone,
    p_diagnosis: String(diagnosis || '').trim() || null,
    p_confirm_duplicate: Boolean(confirmDuplicate),
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

export async function fetchPackages({ patientId = null, state = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('packages')
    .select('id, patient_id, package_type, pricing_mode, enrolled_on, session_limit, fixed_price, state, assigned_doctor, notes')
    .order('enrolled_on', { ascending: false })
    .limit(limit);

  if (patientId) query = query.eq('patient_id', String(patientId).trim());
  if (state) query = query.eq('state', String(state).trim());

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createPackage({
  id = null,
  patientId = '',
  type = '',
  mode = 'fixed',
  limit = 12,
  price = null,
  doctorId = null,
}) {
  const cleanPatient = String(patientId || '').trim();
  if (!cleanPatient) throw new Error('معرف المريض p_patient مطلوب لإنشاء الباقة.');
  const cleanType = String(type || '').trim();
  if (!cleanType) throw new Error('نوع الباقة p_type مطلوب.');

  const normalizedMode = String(mode || '').trim();
  if (!ALLOWED_PACKAGE_MODES.has(normalizedMode)) {
    throw new Error('نمط التسعير p_mode يجب أن يكون fixed أو flexible.');
  }

  const parsedLimit = Number.parseInt(limit, 10);
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 1000) {
    throw new Error('عدد الجلسات p_limit يجب أن يكون رقماً صحيحاً بين 1 و 1000.');
  }

  let parsedPrice = null;
  if (normalizedMode === 'fixed') {
    if (price === null || price === '' || price === undefined) {
      throw new Error('السعر الثابت مطلوب عند اختيار باقة بسعر ثابت (fixed).');
    }
    const num = Number(price);
    if (!Number.isFinite(num) || num < 0 || num > 1000000) {
      throw new Error('السعر الثابت يجب أن يكون بين 0 و 1,000,000.');
    }
    const rounded = Math.round(num * 100) / 100;
    if (Math.abs(num - rounded) > 1e-9) {
      throw new Error('السعر الثابت مسموح بحد أقصى منزلتين عشريتين.');
    }
    parsedPrice = rounded;
  } else {
    parsedPrice = null;
  }

  const finalId = String(id || '').trim() || newBusinessId('PKG');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_create_package', {
    p_id: finalId,
    p_patient: cleanPatient,
    p_type: cleanType,
    p_mode: normalizedMode,
    p_limit: parsedLimit,
    p_price: parsedPrice,
    p_doctor: String(doctorId || '').trim() || null,
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

export async function payPackage({
  op = null,
  packageId = '',
  amount,
  method = 'cash',
  date = null,
  actorRole = null,
}) {
  const cleanPkg = String(packageId || '').trim();
  if (!cleanPkg) throw new Error('معرف الباقة p_package مطلوب لسداد الدفعة.');

  const normalizedMethod = String(method || '').trim();
  if (!ALLOWED_METHODS.has(normalizedMethod)) {
    throw new Error('طريقة الدفع p_method غير مسموحة.');
  }

  const normalizedAmount = validateAndNormalizeAmount(amount);
  const cairoToday = getCairoDateString();
  const normalizedDate = String(date || cairoToday).trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
    throw new Error('تاريخ الدفعة p_date يجب أن يكون بصيغة YYYY-MM-DD.');
  }

  if (actorRole === 'secretary' && normalizedDate !== cairoToday) {
    throw new Error(`السكرتير مقيد بتاريخ اليوم فقط (${cairoToday} بتوقيت القاهرة).`);
  }

  const finalOp = op || newOperationId();
  const { data, error } = await supabase.schema('bedaya').rpc('v131_package_payment', {
    p_op: finalOp,
    p_package: cleanPkg,
    p_amount: normalizedAmount,
    p_method: normalizedMethod,
    p_date: normalizedDate,
  });

  if (error) throw error;
  return { operationId: finalOp, packageId: cleanPkg, date: normalizedDate, result: data };
}

/* ==================== الطابور والحجوزات والجلسات ==================== */

export async function fetchWorklist() {
  const { data, error } = await supabase.schema('bedaya').rpc('v131_worklist');
  if (error) throw error;
  return data || [];
}

export async function fetchQueue({ date = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('queue')
    .select('id, patient_id, package_id, visit_date, queue_number, arrived_at, started_at, finished_at, service, department, state, cancellation_reason')
    .order('queue_number', { ascending: true })
    .limit(limit);

  if (date) query = query.eq('visit_date', date);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function addToQueue({
  id = null,
  patientId = '',
  packageId = null,
  service = '',
  department = '',
  doctorId = null,
}) {
  const cleanPatient = String(patientId || '').trim();
  if (!cleanPatient) throw new Error('معرف المريض p_patient مطلوب للإضافة للطابور.');
  const cleanService = String(service || '').trim();
  if (!cleanService) throw new Error('الخدمة p_service مطلوبة.');
  const cleanDept = String(department || '').trim();
  if (!cleanDept) throw new Error('القسم p_department مطلوب.');

  const finalId = String(id || '').trim() || newBusinessId('Q');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_queue_add', {
    p_id: finalId,
    p_patient: cleanPatient,
    p_package: String(packageId || '').trim() || null,
    p_service: cleanService,
    p_department: cleanDept,
    p_doctor: String(doctorId || '').trim() || null,
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

export async function queueWorkflow({ queueId = '', action = '', payload = {} }) {
  const cleanQueue = String(queueId || '').trim();
  if (!cleanQueue) throw new Error('معرف الطابور p_queue مطلوب.');
  const cleanAction = String(action || '').trim();
  if (!cleanAction) throw new Error('الإجراء p_action مطلوب.');

  const { data, error } = await supabase.schema('bedaya').rpc('v131_queue_workflow', {
    p_queue: cleanQueue,
    p_action: cleanAction,
    p_payload: payload || {},
  });

  if (error) throw error;
  return data;
}

export async function fetchBookings({ date = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('bookings')
    .select('id, patient_id, name, phone, requested_date, requested_time, confirmed_time, department, source, state, staff_id, registered_at')
    .order('requested_date', { ascending: false })
    .limit(limit);

  if (date) query = query.eq('requested_date', date);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function createBooking({
  id = null,
  patientId = '',
  date = null,
  time = '',
  department = '',
}) {
  const cleanPatient = String(patientId || '').trim();
  if (!cleanPatient) throw new Error('معرف المريض p_patient مطلوب للحجز.');
  const cleanDate = String(date || getCairoDateString()).trim();
  const cleanTime = String(time || '').trim();
  if (!cleanTime) throw new Error('وقت الحجز p_time مطلوب.');
  const cleanDept = String(department || '').trim();
  if (!cleanDept) throw new Error('القسم p_department مطلوب.');

  const finalId = String(id || '').trim() || newBusinessId('BK');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_create_booking', {
    p_id: finalId,
    p_patient: cleanPatient,
    p_date: cleanDate,
    p_time: cleanTime,
    p_department: cleanDept,
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

export async function fetchSessions({ date = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('sessions')
    .select('id, operation_id, patient_id, package_id, queue_id, ordinal, visit_date, session_type, price, status, doctor_id, recorded_by')
    .order('visit_date', { ascending: false })
    .limit(limit);

  if (date) query = query.eq('visit_date', date);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function recordSession({
  id = null,
  op = null,
  queueId = '',
  doctorId = '',
  type = '',
  price = null,
  items = [],
}) {
  const cleanQueue = String(queueId || '').trim();
  if (!cleanQueue) throw new Error('معرف الطابور p_queue مطلوب لتسجيل الجلسة.');
  const cleanDoctor = String(doctorId || '').trim();
  if (!cleanDoctor) throw new Error('اختيار الدكتور p_doctor مطلوب لتسجيل الجلسة.');
  const cleanType = String(type || '').trim();
  if (!cleanType) throw new Error('نوع الجلسة p_type مطلوب.');

  let parsedPrice = null;
  if (price !== null && price !== '' && price !== undefined) {
    const num = Number(price);
    if (!Number.isFinite(num) || num < 0 || num > 1000000) {
      throw new Error('سعر الجلسة غير صالح.');
    }
    parsedPrice = Math.round(num * 100) / 100;
  }

  const finalId = String(id || '').trim() || newBusinessId('SES');
  const finalOp = op || newOperationId();

  const { data, error } = await supabase.schema('bedaya').rpc('v131_record_session', {
    p_id: finalId,
    p_op: finalOp,
    p_queue: cleanQueue,
    p_doctor: cleanDoctor,
    p_type: cleanType,
    p_price: parsedPrice,
    p_items: Array.isArray(items) ? items : [],
  });

  if (error) throw error;
  return { id: finalId, operationId: finalOp, result: data };
}

export async function paySingleSession({
  op = null,
  sessionId = '',
  amount,
  method = 'cash',
}) {
  const cleanSession = String(sessionId || '').trim();
  if (!cleanSession) throw new Error('معرف الجلسة p_session مطلوب للسداد.');

  const normalizedMethod = String(method || '').trim();
  if (!ALLOWED_METHODS.has(normalizedMethod)) {
    throw new Error('طريقة الدفع p_method غير مسموحة.');
  }

  const normalizedAmount = validateAndNormalizeAmount(amount);
  const finalOp = op || newOperationId();

  const { data, error } = await supabase.schema('bedaya').rpc('v131_single_session_payment', {
    p_op: finalOp,
    p_session: cleanSession,
    p_amount: normalizedAmount,
    p_method: normalizedMethod,
  });

  if (error) throw error;
  return { operationId: finalOp, sessionId: cleanSession, result: data };
}

/* ==================== الخطط العلاجية والتقارير الطبية ==================== */

export async function fetchTreatmentPlans({ patientId = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('treatment_plans')
    .select('id, patient_id, created_by, plan, revision, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (patientId) query = query.eq('patient_id', String(patientId).trim());

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function saveTreatmentPlan({
  id = null,
  patientId = '',
  plan = {},
  expectedRevision = null,
}) {
  const cleanPatient = String(patientId || '').trim();
  if (!cleanPatient) throw new Error('معرف المريض p_patient مطلوب لحفظ الخطة.');

  const isUpdate = Boolean(String(id || '').trim());
  const finalId = isUpdate ? String(id).trim() : newBusinessId('PLN');
  const parsedExpected =
    isUpdate && expectedRevision !== null && expectedRevision !== ''
      ? Number.parseInt(expectedRevision, 10)
      : null;

  const { data, error } = await supabase.schema('bedaya').rpc('v131_save_plan', {
    p_id: finalId,
    p_patient: cleanPatient,
    p_plan: plan || {},
    p_expected: Number.isNaN(parsedExpected) ? null : parsedExpected,
  });

  if (error) throw error;
  return { id: finalId, revision: data };
}

export async function fetchReportRequests({ patientId = null, packageId = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('report_requests')
    .select('id, patient_id, package_id, trigger_kind, checkpoint, requested_by, requested_at')
    .order('requested_at', { ascending: false })
    .limit(limit);

  if (patientId) query = query.eq('patient_id', String(patientId).trim());
  if (packageId) query = query.eq('package_id', String(packageId).trim());

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function requestMedicalReport({ id = null, patientId = '', packageId = '' }) {
  const cleanPatient = String(patientId || '').trim();
  if (!cleanPatient) throw new Error('معرف المريض p_patient مطلوب لطلب التقرير.');
  const cleanPkg = String(packageId || '').trim();
  if (!cleanPkg) throw new Error('معرف الباقة p_package مطلوب لطلب التقرير.');

  const finalId = String(id || '').trim() || newBusinessId('RREQ');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_request_report', {
    p_id: finalId,
    p_patient: cleanPatient,
    p_package: cleanPkg,
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

export async function fetchMedicalReports({ patientId = null, packageId = null, limit = 100 } = {}) {
  let query = supabase
    .schema('bedaya')
    .from('medical_reports')
    .select('id, patient_id, package_id, request_id, author_id, report_date, snapshot, summary, cycle_metadata, renewal_sessions')
    .order('report_date', { ascending: false })
    .limit(limit);

  if (patientId) query = query.eq('patient_id', String(patientId).trim());
  if (packageId) query = query.eq('package_id', String(packageId).trim());

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

export async function submitMedicalReport({
  id = null,
  requestId = '',
  snapshot = {},
  summary = '',
}) {
  const cleanReq = String(requestId || '').trim();
  if (!cleanReq) throw new Error('معرف طلب التقرير p_request مطلوب.');
  const cleanSummary = String(summary || '').trim();
  if (!cleanSummary) throw new Error('ملخص التقرير p_summary مطلوب.');

  const finalId = String(id || '').trim() || newBusinessId('REP');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_submit_report', {
    p_id: finalId,
    p_request: cleanReq,
    p_snapshot: snapshot || {},
    p_summary: cleanSummary,
  });

  if (error) throw error;
  return { id: finalId, result: data };
}

/* ==================== العمليات الإضافية ==================== */

export async function changePackageLimit({ packageId = '', expectedLimit, newLimit }) {
  const cleanPkg = String(packageId || '').trim();
  if (!cleanPkg) throw new Error('معرف الباقة p_package مطلوب.');
  const exp = Number.parseInt(expectedLimit, 10);
  const lim = Number.parseInt(newLimit, 10);
  if (!Number.isInteger(exp) || !Number.isInteger(lim) || lim < 1 || lim > 1000) {
    throw new Error('عدد الجلسات الحالي والجديد يجب أن يكونا أرقاماً صحيحة صالحة.');
  }

  const { error } = await supabase.schema('bedaya').rpc('v131_change_package_limit', {
    p_package: cleanPkg,
    p_expected: exp,
    p_limit: lim,
  });
  if (error) throw error;
  return { packageId: cleanPkg, newLimit: lim };
}

export async function fetchDeferrals({ limit = 100 } = {}) {
  const { data, error } = await supabase
    .schema('bedaya')
    .from('package_day_deferrals')
    .select('id, package_id, patient_id, doctor_id, requested_by, requested_on, reason, state, acknowledged_at')
    .order('requested_on', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data || [];
}

export async function deferPackageToday({ op = null, packageId = '', doctorId = '', reason = '' }) {
  const cleanPkg = String(packageId || '').trim();
  const cleanDoc = String(doctorId || '').trim();
  const cleanReason = String(reason || '').trim();
  if (!cleanPkg) throw new Error('معرف الباقة مطلوب.');
  if (!cleanDoc) throw new Error('اختيار الدكتور مطلوب.');
  if (!cleanReason) throw new Error('سبب التأجيل مطلوب.');

  const finalOp = op || newOperationId();
  const { data, error } = await supabase.schema('bedaya').rpc('v131_defer_today', {
    p_op: finalOp,
    p_package: cleanPkg,
    p_doctor: cleanDoc,
    p_reason: cleanReason,
  });
  if (error) throw error;
  return { id: data || finalOp };
}

export async function ackDeferral(deferralId) {
  const cleanId = String(deferralId || '').trim();
  if (!cleanId) throw new Error('معرف طلب التأجيل مطلوب.');
  const { error } = await supabase.schema('bedaya').rpc('v131_ack_deferral', { p_id: cleanId });
  if (error) throw error;
}

export async function assignSupportStaff({ queueId = '', staffId = '' }) {
  const cleanQueue = String(queueId || '').trim();
  const cleanStaff = String(staffId || '').trim();
  if (!cleanQueue) throw new Error('معرف الطابور p_queue مطلوب.');
  if (!cleanStaff) throw new Error('اختيار المساعد/التمريض مطلوب.');

  const { error } = await supabase.schema('bedaya').rpc('v131_assign_support', {
    p_queue: cleanQueue,
    p_staff: cleanStaff,
  });
  if (error) throw error;
}

export async function fetchSessionFollowups({ limit = 100 } = {}) {
  const { data, error } = await supabase
    .schema('bedaya')
    .from('session_followups')
    .select('id, session_id, patient_id, staff_id, recorded_at, details')
    .order('recorded_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data || [];
}

export async function addSupportNote({ id = null, queueId = '', sessionId = '', details = {} }) {
  const cleanQueue = String(queueId || '').trim();
  const cleanSession = String(sessionId || '').trim();
  if (!cleanQueue) throw new Error('معرف الطابور p_queue مطلوب.');
  if (!cleanSession) throw new Error('معرف الجلسة p_session مطلوب.');

  const finalId = String(id || '').trim() || newBusinessId('SUP');
  const { data, error } = await supabase.schema('bedaya').rpc('v131_support_note', {
    p_id: finalId,
    p_queue: cleanQueue,
    p_session: cleanSession,
    p_details: details || {},
  });
  if (error) throw error;
  return { id: data || finalId };
}

/* ==================== طبقة مواءمة سريرية وواجهة (V13.1) ==================== */

export const CLINICAL_RED_FLAGS = Object.freeze([
  'فقدان تحكم بالبول أو البراز',
  'خدر سرجي (Saddle Anesthesia)',
  'حرارة أو علامات عدوى جهازية',
  'ألم ليلي شديد لا يستجيب للراحة',
  'اشتباه كسر أو فقدان مفاجئ للقوة',
]);

export const CLINICAL_CONTRAINDICATIONS = Object.freeze([
  'حمل',
  'جهاز منظم ضربات القلب (Pacemaker)',
  'جلطة وريدية عميقة حديثة (DVT)',
  'جرح مفتوح أو نزيف نشط',
  'عدوى جلدية أو التهاب حاد غير منضبط',
]);

export const CLINICAL_MODALITIES = Object.freeze([
  'TECAR / INDIBA',
  'Focused / Radial Shockwave',
  'Laser / PEMF',
  'TENS / EMS / NMES',
  'Traction',
  'Therapeutic Exercise & Motor Control',
]);

export const PT_DIAGNOSIS_LIBRARY = Object.freeze({
  'العمود الفقري': [
    'انزلاق غضروفي قطني (Lumbar Disc Herniation)',
    'انزلاق غضروفي عنقي (Cervical Disc Herniation)',
    'انزلاق غضروفي صدري (Thoracic Disc)',
    'آلام أسفل الظهر (Low Back Pain - LBP)',
    'عرق النسا (Sciatica)',
    'اعتلال جذور الأعصاب العنقية (Cervical Radiculopathy)',
    'خشونة فقرات الرقبة (Cervical Spondylosis)',
    'خشونة الفقرات القطنية (Lumbar Spondylosis)',
    'ضيق القناة العصبية (Spinal Stenosis)',
    'تزحزح فقاري (Spondylolisthesis)',
    'التهاب المفاصل الوجيهية (Facet Joint Syndrome)',
    'التهاب المفصل العجزي الحرقفي (SI Joint Dysfunction)',
    'اعوجاج العمود الفقري (Scoliosis)',
    'تحدب الظهر (Kyphosis / Postural)',
    'شد عضلي / ألم ليفي عضلي (Myofascial Pain)',
    'إصابة الرقبة الارتدادية (Whiplash Injury)',
    'صداع عنقي المنشأ (Cervicogenic Headache)',
    'آلام العصعص (Coccydynia)',
  ],
  'الكتف والطرف العلوي واليد': [
    'تيبس الكتف (Frozen Shoulder / Adhesive Capsulitis)',
    'اختناق أوتار الكتف (Shoulder Impingement)',
    'تمزق أوتار الكفة المدورة (Rotator Cuff Tear)',
    'التهاب وتر العضلة ذات الرأسين (Biceps Tendinitis)',
    'خلع الكتف المتكرر / عدم ثبات الكتف (Shoulder Instability)',
    'تمزق شفا الكتف (SLAP / Bankart Lesion)',
    'مرفق التنس (Tennis Elbow - Lateral Epicondylitis)',
    'مرفق الجولف (Golfer\'s Elbow - Medial Epicondylitis)',
    'تيبس الكوع بعد الكسور والجبس',
    'اختناق العصب الأوسط (Carpal Tunnel Syndrome)',
    'اختناق العصب الزندي (Cubital Tunnel Syndrome)',
    'التهاب أوتار الإبهام (De Quervain\'s Tenosynovitis)',
    'الإصبع الزنادي (Trigger Finger)',
    'قطع وإصلاح أوتار اليد (Hand Tendon Repair)',
    'تأهيل ما بعد كسور الرسغ واليد (Colles / Wrist)',
    'متلازمة الألم الناحي المركب (CRPS / Sudeck\'s)',
  ],
  'الحوض والركبة والقدم والملاعب': [
    'خشونة الركبة (Knee OA)',
    'تأهيل الرباط الصليبي الأمامي (ACL Rehab)',
    'تأهيل الرباط الصليبي الخلفي (PCL Rehab)',
    'إصابة الأربطة الجانبية للركبة (MCL / LCL)',
    'تمزق الغضروف الهلالي (Meniscus Tear)',
    'ألم صابونة الركبة (Patellofemoral Pain / Chondromalacia)',
    'التهاب وتر الصابونة (Jumper\'s Knee)',
    'متلازمة الشريط الحرقفي الظنبوبي (IT Band Syndrome)',
    'تغيير مفصل الركبة الكلي (TKR)',
    'خشونة مفصل الحوض (Hip OA)',
    'اختناق مفصل الحوض (Hip Impingement - FAI)',
    'التهاب جراب الحوض (Trochanteric Bursitis)',
    'تغيير مفصل الفخذ (THR)',
    'تمزق عضلي (ضامة / خلفية / أمامية / سمانة)',
    'التواء الكاحل (Ankle Sprain)',
    'التهاب أو قطع وتر أكيليس (Achilles Tendinopathy/Repair)',
    'شوكة عظمية / التهاب اللفافة الأخمصية (Plantar Fasciitis)',
    'ألم قصبة الساق (Shin Splints)',
    'تيبس ما بعد الكسور والجبس',
    'تأهيل ما بعد العمليات الجراحية العظمية',
  ],
  'المخ والأعصاب للكبار والاتزان': [
    'جلطة دماغية / شلل نصفي (Post-Stroke Hemiplegia)',
    'العصب السابع (Bell\'s Palsy)',
    'التصلب المتعدد (Multiple Sclerosis - MS)',
    'شلل الرعاش (Parkinson\'s Disease)',
    'إصابة الحبل الشوكي (SCI - شلل سفلي / رباعي)',
    'إصابات الرأس والدماغ (TBI)',
    'التهاب الأعصاب الطرفية (Peripheral Neuropathy)',
    'متلازمة جيلان باريه (GBS)',
    'سقوط القدم (Foot Drop)',
    'إصابة العصب الكعبري / سقوط الرسغ (Wrist Drop)',
    'رنح مخيخي / عدم اتزان (Ataxia)',
    'دوار حركي حميد / تأهيل دهليزي (BPPV / Vestibular Rehab)',
    'اعتلال عضلي / وهن عضلي (Myopathy / Myasthenia)',
  ],
  'الأطفال والتكامل الحسي والتغذية الفموية': [
    'تأخر حركي عام (Global Developmental Delay)',
    'شلل دماغي تشنجي / رخو (Cerebral Palsy)',
    'إصابة الضفيرة العضدية / ملخ الولادة (Brachial Plexus / Erb\'s Palsy)',
    'اعوجاج الرقبة العضلي الخلقي (Congenital Muscular Torticollis)',
    'القدم المخلبية (Clubfoot / CTEV)',
    'اضطرابات التكامل الحسي (Sensory Integration Dysfunction)',
    'اضطرابات التغذية والبلع الفموي (Oromotor Feeding Therapy)',
    'ضمور العضلات الشوكي / الدوشين (SMA / DMD)',
    'الصلب المشقوق (Spina Bifida)',
  ],
  'تخصصات متقدمة': [
    'تورم ليمفاوي (Lymphedema - طرف علوي / سفلي)',
    'تأهيل ما بعد استئصال الثدي (Post-Mastectomy)',
    'صحة الحوض وسلس البول (Pelvic Floor Rehab)',
    'صحة الرجل وتأهيل قاع الحوض (Men\'s Health)',
    'آلام الحوض المزمنة (Chronic Pelvic Pain)',
    'تأهيل ما بعد الولادة وانفصال عضلات البطن (Diastasis Recti)',
    'التهاب المفاصل الروماتويدي / التيبس الفقاري (RA / AS)',
    'التهاب المفصل الفكي الصدغي (TMJ Dysfunction)',
    'تأهيل القلب والصدر والتنفس (Cardiopulmonary Rehab)',
    'تأهيل المسنين والوقاية من السقوط (Geriatric Rehab)',
    'تخسيس وتنسيق قوام (Physio-Aesthetics)',
    'أخرى',
  ],
});

export function buildClinicalPlanPayload({
  diagnosis = '',
  redFlags = [],
  contraindications = [],
  modalities = [],
  doctorAssignments = {},
  notes = '',
  status = 'open',
} = {}) {
  return {
    schema_version: 'v13.1',
    diagnosis: String(diagnosis || '').trim(),
    red_flags: Array.isArray(redFlags) ? redFlags : [],
    contraindications: Array.isArray(contraindications) ? contraindications : [],
    modalities: Array.isArray(modalities) ? modalities : [],
    doctor_assignments: doctorAssignments && typeof doctorAssignments === 'object' ? doctorAssignments : {},
    notes: String(notes || '').trim(),
    status: status === 'closed' ? 'closed' : 'open',
  };
}

export async function saveClinicalPlanWithMeta({
  planId = null,
  patientId = '',
  expectedRevision = null,
  clinicalData = {},
}) {
  const plan = buildClinicalPlanPayload(clinicalData);
  return saveTreatmentPlan({
    id: planId,
    patientId,
    plan,
    expectedRevision,
  });
}

export async function postAssessmentCash({
  op = null,
  patientId = '',
  date = null,
  amount,
  method = 'cash',
  description = '',
  actorRole = null,
}) {
  const baseOp = op || newOperationId();
  const cashRef = normalizeCashRef(null, baseOp);
  return postCash({
    op: baseOp,
    ref: cashRef,
    patientId,
    date,
    direction: 'in',
    category: 'assessment',
    description: String(description || 'رسوم كشف / تقييم جديد').trim(),
    amount,
    method,
    actorRole,
  });
}

/* ==================== آخر طبقة: رقابة، عكس قيود، تأجيل، وملاحظات داعمة ==================== */

export function formatBedayaError(err, fallback = 'حدث خطأ غير متوقع أثناء تنفيذ العملية.') {
  if (!err) return fallback;
  const msg = String(err?.message || err?.details || err?.hint || '').trim();
  if (!msg) return fallback;
  return msg;
}

export async function safeRunBedaya(fn, fallbackMessage = 'تعذر إتمام العملية.') {
  try {
    const data = await fn();
    return { ok: true, data, error: null };
  } catch (err) {
    console.error('[BedayaV13.1]', err);
    return { ok: false, data: null, error: formatBedayaError(err, fallbackMessage) };
  }
}

export async function fetchCashReviewQueue() {
  return getCashReviewList();
}

export async function approveCashReview({ transactionId, expectedReversed = false, reviewed = true }) {
  return setCashReview({ transactionId, expectedReversed, reviewed });
}

export async function reverseCashEntry({ transactionId, op = null, reason = '' }) {
  return reverseCash({ transactionId, op: op || newOperationId(), reason });
}

export async function reversePackagePaymentEntry({ paymentId, op = null, reason = '' }) {
  return reversePackagePayment({ paymentId, op: op || newOperationId(), reason });
}

export async function adjustPackageSessionLimit({ packageId, expectedLimit, newLimit }) {
  return changePackageLimit({ packageId, expectedLimit, newLimit });
}

export async function requestTodayDeferral({ op = null, packageId, doctorId, reason }) {
  return deferPackageToday({ op: op || newOperationId(), packageId, doctorId, reason });
}

export async function acknowledgeDeferralRequest(deferralId) {
  return ackDeferral(deferralId);
}

export async function assignQueueSupportStaff({ queueId, staffId }) {
  return assignSupportStaff({ queueId, staffId });
}

export async function saveSessionSupportNote({ id = null, queueId, sessionId, details = {} }) {
  return addSupportNote({ id, queueId, sessionId, details });
}

export async function runQueueWorkflowAction({ queueId, action, payload = {} }) {
  return queueWorkflow({ queueId, action, payload });
}

export async function recordClinicSession({
  id = null,
  op = null,
  queueId,
  doctorId,
  type,
  price = null,
  items = [],
}) {
  return recordSession({
    id,
    op: op || newOperationId(),
    queueId,
    doctorId,
    type,
    price,
    items,
  });
}

export async function settleSingleClinicSession({ op = null, sessionId, amount, method = 'cash' }) {
  return paySingleSession({
    op: op || newOperationId(),
    sessionId,
    amount,
    method,
  });
}

export async function settlePackagePayment({
  op = null,
  packageId,
  amount,
  method = 'cash',
  date = null,
  actorRole = null,
}) {
  return payPackage({
    op: op || newOperationId(),
    packageId,
    amount,
    method,
    date: date || getCairoDateString(),
    actorRole,
  });
}
