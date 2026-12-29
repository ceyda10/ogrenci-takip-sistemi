/* =========================================================
   Öğrenci Takip Sistemi — Supabase istemcisi
   Tüm veriler Supabase'de tutulur; localStorage kullanılmaz.
   Oturum belirteci yalnızca bu sekmenin sessionStorage'ında durur.
   ========================================================= */
(() => {
    'use strict';

    const cfg = window.APP_CONFIG || {};
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: {
            storage: window.sessionStorage,
            storageKey: 'ots-auth',
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            flowType: 'pkce'
        }
    });

    const PASS = 50;
    const state = {
        user: null,
        profile: null,
        rows: [],
        search: '',
        course: '',
        status: '',
        sort: { key: 'student_name', dir: 1 },
        courses: [],
        records: [],
        charts: {},
        authMode: 'login',
        loadingProfileFor: null
    };

    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const redirectUrl = () => window.location.origin + window.location.pathname;
    const isTeacher = () => state.profile?.role === 'teacher';

    /* ---------------- Görünüm yönetimi ---------------- */
    const views = ['viewLoading', 'viewAuth', 'viewOnboarding', 'viewApp'];
    function show(id) {
        views.forEach((v) => { $('#' + v).hidden = v !== id; });
    }

    /* ---------------- Bildirim ---------------- */
    function toast(msg, type = 'info') {
        const el = document.createElement('div');
        el.className = `toast toast-${type}`;
        el.textContent = msg;
        $('#toasts').appendChild(el);
        requestAnimationFrame(() => el.classList.add('show'));
        setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 4200);
    }

    const ERRORS = [
        [/invalid login credentials/i, 'E-posta veya şifre hatalı.'],
        [/email not confirmed/i, 'E-posta adresin henüz doğrulanmamış. Gelen kutunu kontrol et.'],
        [/user already registered/i, 'Bu e-posta ile zaten bir hesap var.'],
        [/password should be at least/i, 'Şifre en az 6 karakter olmalı.'],
        [/unable to validate email|invalid email/i, 'Geçerli bir e-posta adresi gir.'],
        [/rate limit|too many requests|security purposes/i, 'Çok fazla deneme yapıldı. Lütfen biraz sonra tekrar dene.'],
        [/row-level security/i, 'Bu işlem için yetkin yok.'],
        [/failed to fetch|network/i, 'Sunucuya ulaşılamadı. İnternet bağlantını kontrol et.'],
        [/could not find the (table|function)/i, 'Veritabanı kurulmamış: supabase/schema.sql dosyasını SQL Editor’de çalıştır.'],
        [/provider is not enabled/i, 'Google girişi Supabase panelinde etkin değil.']
    ];
    function errText(err) {
        const m = err?.message || String(err);
        const hit = ERRORS.find(([re]) => re.test(m));
        return hit ? hit[1] : m;
    }

    function setBusy(btn, busy, label) {
        if (!btn) return;
        if (busy) {
            btn.dataset.label = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = `<span class="spinner sm"></span>${label || 'Lütfen bekleyin…'}`;
        } else {
            btn.disabled = false;
            if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
        }
    }

    /* ---------------- Modal ---------------- */
    let modalResolve = null;
    function openModal(title, html, onMount, wide = false) {
        $("#modal .modal").classList.toggle("modal-wide", wide);
        $('#modalTitle').textContent = title;
        $('#modalBody').innerHTML = html;
        $('#modal').hidden = false;
        requestAnimationFrame(() => $('#modal').classList.add('open'));
        onMount?.($('#modalBody'));
        const first = $('#modalBody input:not([disabled]), #modalBody button');
        first?.focus();
        return new Promise((res) => { modalResolve = res; });
    }
    function closeModal(result) {
        $('#modal').classList.remove('open');
        setTimeout(() => { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }, 150);
        if (modalResolve) { modalResolve(result); modalResolve = null; }
    }
    $('#modal').addEventListener('click', (e) => {
        if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(null);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !$('#modal').hidden) closeModal(null);
    });

    function confirmDialog(title, text, okLabel = 'Onayla', danger = false) {
        return openModal(title, `
            <p class="muted">${esc(text)}</p>
            <div class="modal-actions">
                <button class="btn btn-ghost" data-close>Vazgeç</button>
                <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="confirmOk">${esc(okLabel)}</button>
            </div>`, (body) => {
            body.querySelector('#confirmOk').addEventListener('click', () => closeModal(true));
        });
    }

    /* ---------------- Kimlik doğrulama ---------------- */
    function setAuthMode(mode) {
        state.authMode = mode;
        $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
        $$('.register-only').forEach((el) => { el.hidden = mode !== 'register'; });
        $$('.login-only').forEach((el) => { el.hidden = mode !== 'login'; });
        $('#authSubmit').textContent = mode === 'login' ? 'Giriş Yap' : 'Hesap Oluştur';
        $('#authPassword').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
        syncRolePickers();
    }
    $$('.tab').forEach((t) => t.addEventListener('click', () => setAuthMode(t.dataset.mode)));

    function syncRolePickers() {
        [['authRole', '#authForm'], ['onboardRole', '#onboardForm']].forEach(([name, form]) => {
            const role = $(`input[name="${name}"]:checked`)?.value;
            $$(`${form} .student-only`).forEach((el) => { el.hidden = role !== 'student'; });
        });
    }
    document.addEventListener('change', (e) => {
        if (e.target.name === 'authRole' || e.target.name === 'onboardRole') syncRolePickers();
    });

    $('#authForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('#authEmail').value.trim();
        const password = $('#authPassword').value;
        if (!/^\S+@\S+\.\S+$/.test(email)) return toast('Geçerli bir e-posta adresi gir.', 'error');
        if (password.length < 6) return toast('Şifre en az 6 karakter olmalı.', 'error');

        const btn = $('#authSubmit');
        setBusy(btn, true);
        try {
            if (state.authMode === 'login') {
                const { error } = await sb.auth.signInWithPassword({ email, password });
                if (error) throw error;
            } else {
                const full_name = $('#authName').value.trim();
                if (!full_name) throw new Error('Ad soyad gir.');
                const role = $('input[name="authRole"]:checked').value;
                const student_number = role === 'student' ? $('#authNumber').value.trim() : '';
                const { data, error } = await sb.auth.signUp({
                    email,
                    password,
                    options: { data: { full_name, role, student_number }, emailRedirectTo: redirectUrl() }
                });
                if (error) throw error;
                if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
                    throw new Error('User already registered');
                }
                if (!data.session) {
                    await openModal('E-postanı doğrula', `
                        <div class="notice">
                            <p><strong>${esc(email)}</strong> adresine bir doğrulama bağlantısı gönderdik.</p>
                            <p class="muted">Bağlantıya tıkladıktan sonra giriş yapabilirsin. Spam klasörünü de kontrol etmeyi unutma.</p>
                        </div>
                        <div class="modal-actions"><button class="btn btn-primary" data-close>Tamam</button></div>`);
                    setAuthMode('login');
                }
            }
        } catch (err) {
            toast(errText(err), 'error');
        } finally {
            setBusy(btn, false);
        }
    });

    $('#googleBtn').addEventListener('click', async () => {
        const btn = $('#googleBtn');
        setBusy(btn, true, 'Google’a yönlendiriliyor…');
        const { error } = await sb.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: redirectUrl(), queryParams: { prompt: 'select_account' } }
        });
        if (error) { setBusy(btn, false); toast(errText(error), 'error'); }
    });

    $('#forgotBtn').addEventListener('click', async () => {
        const email = await openModal('Şifre sıfırlama', `
            <form id="resetForm">
                <div class="field"><label for="resetEmail">E-posta</label>
                <input type="email" id="resetEmail" required value="${esc($('#authEmail').value)}"></div>
                <p class="muted small">Şifreni yenilemen için bir bağlantı göndereceğiz.</p>
                <div class="modal-actions">
                    <button type="button" class="btn btn-ghost" data-close>Vazgeç</button>
                    <button class="btn btn-primary">Bağlantı gönder</button>
                </div>
            </form>`, (body) => {
            body.querySelector('#resetForm').addEventListener('submit', (e) => {
                e.preventDefault();
                closeModal(body.querySelector('#resetEmail').value.trim());
            });
        });
        if (!email) return;
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectUrl() });
        if (error) return toast(errText(error), 'error');
        toast('Şifre sıfırlama bağlantısı gönderildi.', 'success');
    });

    async function askNewPassword() {
        const pw = await openModal('Yeni şifre belirle', `
            <form id="pwForm">
                <div class="field"><label for="newPw">Yeni şifre</label>
                <input type="password" id="newPw" minlength="6" required autocomplete="new-password"></div>
                <div class="modal-actions"><button class="btn btn-primary">Kaydet</button></div>
            </form>`, (body) => {
            body.querySelector('#pwForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const v = body.querySelector('#newPw').value;
                if (v.length < 6) return toast('Şifre en az 6 karakter olmalı.', 'error');
                closeModal(v);
            });
        });
        if (!pw) return;
        const { error } = await sb.auth.updateUser({ password: pw });
        if (error) return toast(errText(error), 'error');
        toast('Şifren güncellendi.', 'success');
    }

    async function logout() {
        await sb.auth.signOut();
        state.user = null; state.profile = null; state.rows = [];
        show('viewAuth');
    }
    document.addEventListener('click', (e) => {
        if (e.target.closest('[data-action="logout"]')) logout();
    });

    /* ---------------- Profil ---------------- */
    async function loadProfile(user) {
        const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
        if (error) throw error;
        return data;
    }

    async function handleSession(session) {
        if (!session) {
            state.user = null; state.profile = null;
            show('viewAuth');
            return;
        }
        if (state.user?.id === session.user.id && state.profile) { state.user = session.user; return; }
        if (state.loadingProfileFor === session.user.id) return;
        state.loadingProfileFor = session.user.id;
        state.user = session.user;
        try {
            show('viewLoading');
            const profile = await loadProfile(session.user);
            if (!profile || !profile.role) {
                const meta = session.user.user_metadata || {};
                $('#onboardName').value = profile?.full_name || meta.full_name || meta.name || '';
                $('#onboardNumber').value = profile?.student_number || '';
                syncRolePickers();
                show('viewOnboarding');
                return;
            }
            state.profile = profile;
            enterApp();
        } catch (err) {
            toast(errText(err), 'error');
            show('viewAuth');
        } finally {
            state.loadingProfileFor = null;
        }
    }

    $('#onboardForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = e.submitter || $('#onboardForm button[type="submit"]');
        const role = $('input[name="onboardRole"]:checked').value;
        setBusy(btn, true);
        const { data, error } = await sb.rpc('save_my_profile', {
            p_full_name: $('#onboardName').value.trim(),
            p_student_number: role === 'student' ? $('#onboardNumber').value.trim() : null,
            p_role: role
        });
        setBusy(btn, false);
        if (error) return toast(errText(error), 'error');
        state.profile = data;
        enterApp();
    });

    $('#profileBtn').addEventListener('click', async () => {
        const p = state.profile;
        const saved = await openModal('Profil', `
            <form id="profileForm">
                <div class="field"><label>E-posta</label><input value="${esc(p.email || state.user?.email)}" disabled></div>
                <div class="field"><label for="pName">Ad Soyad</label><input id="pName" value="${esc(p.full_name)}" required></div>
                ${p.role === 'student' ? `<div class="field"><label for="pNumber">Öğrenci No</label><input id="pNumber" inputmode="numeric" value="${esc(p.student_number)}" placeholder="20250101"></div>` : ''}
                <p class="muted small">Hesap türü: <strong>${p.role === 'teacher' ? 'Öğretmen' : 'Öğrenci'}</strong></p>
                <div class="modal-actions">
                    <button type="button" class="btn btn-ghost" data-close>Vazgeç</button>
                    <button class="btn btn-primary">Kaydet</button>
                </div>
            </form>`, (body) => {
            body.querySelector('#profileForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = e.submitter;
                setBusy(btn, true);
                const { data, error } = await sb.rpc('save_my_profile', {
                    p_full_name: body.querySelector('#pName').value.trim(),
                    p_student_number: body.querySelector('#pNumber')?.value.trim() || null,
                    p_role: null
                });
                setBusy(btn, false);
                if (error) return toast(errText(error), 'error');
                closeModal(data);
            });
        });
        if (saved) {
            state.profile = saved;
            renderUser();
            toast('Profil kaydedildi.', 'success');
            loadData();
        }
    });

    /* ---------------- Uygulama ---------------- */
    function renderUser() {
        const p = state.profile;
        const name = p.full_name || p.email || 'Kullanıcı';
        const avatarUrl = state.user?.user_metadata?.avatar_url;
        const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toLocaleUpperCase('tr');
        $('#userAvatar').innerHTML = avatarUrl ? `<img src="${esc(avatarUrl)}" alt="" referrerpolicy="no-referrer">` : esc(initials);
        $('#userName').textContent = name;
        $('#userRole').textContent = isTeacher() ? 'Öğretmen' : 'Öğrenci';
        $('#greeting').textContent = `Hoş geldin, ${name.split(/\s+/)[0]} 👋`;
        $('#subGreeting').textContent = isTeacher()
            ? 'Notları ekleyebilir, düzenleyebilir ve dışa aktarabilirsin.'
            : `${p.student_number ? `Öğrenci No: ${p.student_number} — ` : ''}Öğretmenlerin girdiği notların burada görünür.`;
        document.body.classList.toggle('is-teacher', isTeacher());
        document.body.classList.toggle('is-student', !isTeacher());
        $('#myPanel').hidden = isTeacher();
    }

    function enterApp() {
        renderUser();
        show('viewApp');
        if (window.location.search || window.location.hash) {
            history.replaceState(null, '', redirectUrl());
        }
        loadData();
    }

    /* ---------------- Veri ---------------- */
    const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>';
    const ICON_DEL = '<svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>';
    const fmt = (v) => (v === null || v === undefined ? '-' : (Math.round(v * 10) / 10).toFixed(1));
    const pct = (w) => `%${+Number(w).toFixed(2)}`;

    async function loadData() {
        $('#tableBody').innerHTML = `<tr><td colspan="6" class="empty"><span class="spinner sm"></span> Yükleniyor…</td></tr>`;
        const [courses, grades] = await Promise.all([
            sb.from('courses').select('id, name, assessments(id, name, weight, sort_order)'),
            sb.rpc('list_grades')
        ]);
        const error = courses.error || grades.error;
        if (error) {
            $('#tableBody').innerHTML = `<tr><td colspan="6" class="empty">${esc(errText(error))}</td></tr>`;
            return toast(errText(error), 'error');
        }
        state.courses = (courses.data || [])
            .map((c) => ({
                ...c,
                assessments: (c.assessments || [])
                    .map((a) => ({ ...a, weight: Number(a.weight) }))
                    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
            }))
            .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
        state.rows = grades.data || [];
        buildRecords();
        renderAll();
        renderCourseSelect();
        renderExamGrid();
        loadStudents();
    }

    const courseById = (id) => state.courses.find((c) => c.id === Number(id));

    // Ağırlıklı ortalama: girilmiş sınavların yüzdeleriyle hesaplanır; tüm sınavlar girildiyse "tamamlandı".
    function calcAvg(course, grades) {
        const items = course ? course.assessments : [];
        let sw = 0, sg = 0, done = 0;
        items.forEach((a) => {
            const g = grades[a.id];
            if (g !== undefined && g !== null && g !== '') { sw += a.weight; sg += Number(g) * a.weight; done++; }
        });
        return { avg: sw ? sg / sw : null, complete: items.length > 0 && done === items.length, done, total: items.length };
    }

    function statusOf(rec) {
        if (rec.avg === null) return 'none';
        if (!rec.complete) return 'ongoing';
        return rec.avg >= PASS ? 'pass' : 'fail';
    }
    const STATUS = {
        pass: ['badge-pass', 'Geçti'],
        fail: ['badge-fail', 'Kaldı'],
        ongoing: ['badge-wait', 'Devam ediyor'],
        none: ['badge-wait', '—']
    };
    const statusBadge = (rec) => { const [c, t] = STATUS[statusOf(rec)]; return `<span class="badge ${c}">${t}</span>`; };

    function letterGradeOf(avg) {
  if (avg === null || avg === undefined || Number.isNaN(avg)) return null;
  if (avg >= 90) return { letter: 'AA', gpa: 4.0, cls: 'lg-high' };
  if (avg >= 85) return { letter: 'BA', gpa: 3.5, cls: 'lg-high' };
  if (avg >= 80) return { letter: 'BB', gpa: 3.0, cls: 'lg-high' };
  if (avg >= 70) return { letter: 'CB', gpa: 2.5, cls: 'lg-high' };
  if (avg >= 60) return { letter: 'CC', gpa: 2.0, cls: 'lg-mid' };
  if (avg >= 55) return { letter: 'DC', gpa: 1.5, cls: 'lg-mid' };
  if (avg >= 50) return { letter: 'DD', gpa: 1.0, cls: 'lg-mid' };
  return { letter: 'FF', gpa: 0.0, cls: 'lg-low' };
}
const letterBadge = (avg) => {
  const lg = letterGradeOf(avg);
  return lg ? `<span class="letter-badge ${lg.cls}" title="4'lük: ${lg.gpa.toFixed(2)}">${lg.letter}</span>` : '';
};
// Eksik sınavları olan bir derste hedef ortalamaya ulaşmak için gereken notu hesaplar
function neededForTarget(rec, targetAvg) {
  let earned = 0;
  let remainingWeight = 0;

  (rec.exams || []).forEach((ex) => {
    const w = Number(ex.weight) > 1 ? Number(ex.weight) / 100 : Number(ex.weight);
    const hasScore = ex.score !== null && ex.score !== undefined && ex.score !== '' && !Number.isNaN(Number(ex.score));
    if (hasScore) {
      earned += Number(ex.score) * w;
    } else {
      remainingWeight += w;
    }
  });

  if (remainingWeight <= 0) return null; // Tüm sınavlar girilmiş
  return (targetAvg - earned) / remainingWeight;
}

function formatNeeded(val) {
  if (val === null) return '<span class="muted">-</span>';
  if (val <= 0) return '<span style="color:var(--green);font-weight:600">Zaten garanti</span>';
  if (val > 100) return `<span style="color:var(--red);font-weight:600">Ulaşılamaz (${val.toFixed(1)})</span>`;
  return `<strong>${val.toFixed(1)}</strong>`;
}

function openTargetModal(rec) {
  const targets = [
    { label: 'AA (4.00)', avg: 90 },
    { label: 'BA (3.50)', avg: 85 },
    { label: 'BB (3.00)', avg: 80 },
    { label: 'CB (2.50)', avg: 70 },
    { label: 'CC (2.00)', avg: 60 },
    { label: 'DC (1.50)', avg: 55 },
    { label: 'DD (1.00 - Geçme)', avg: 50 },
  ];

  const rowsHtml = targets.map((t) => {
    const needed = neededForTarget(rec, t.avg);
    return `
      <tr>
        <td>${t.label} <span class="muted">(${t.avg})</span></td>
        <td style="text-align:right">${formatNeeded(needed)}</td>
      </tr>`;
  }).join('');

  $('#modalTitle').textContent = `🎯 Hedef Not: ${rec.course}`;
  $('#modalBody').innerHTML = `
    <p class="muted" style="margin-bottom:12px">
      ${esc(rec.student_name)} — Kalan sınav(lar)dan hedef ortalamaya ulaşmak için gereken en düşük not:
    </p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:14px">
      <thead>
        <tr>
          <th style="text-align:left;padding:6px 0;border-bottom:1px solid var(--border)">Hedef Harf Notu</th>
          <th style="text-align:right;padding:6px 0;border-bottom:1px solid var(--border)">Gereken Not</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="display:flex;gap:8px;align-items:center;padding-top:10px;border-top:1px solid var(--border)">
      <label for="customTargetInput" style="font-size:.9rem;white-space:nowrap">Özel hedef:</label>
      <input id="customTargetInput" type="number" min="0" max="100" step="1" placeholder="Örn: 75" style="width:90px">
      <span id="customTargetResult" style="margin-left:auto;font-size:.92rem"></span>
    </div>
  `;

  $('#modal').hidden = false;

  const input = $('#customTargetInput');
  const out = $('#customTargetResult');
  input.addEventListener('input', () => {
    const val = Number(input.value);
    if (!input.value || Number.isNaN(val)) {
      out.innerHTML = '';
      return;
    }
    out.innerHTML = formatNeeded(neededForTarget(rec, val));
  });
}
    // Her satır bir sınav notu → öğrenci × ders kayıtlarına gruplanır.
    function buildRecords() {
        const map = new Map();
        state.rows.forEach((r) => {
            const key = `${r.student_key}|${r.course_id}`;
            let rec = map.get(key);
            if (!rec) {
                rec = {
                    key, student_key: r.student_key, student_id: r.student_id, student_number: r.student_number,
                    student_name: r.student_name, is_own: r.is_own, course_id: r.course_id, course: r.course, grades: {}
                };
                map.set(key, rec);
            }
            rec.grades[r.assessment_id] = r.grade;
        });
        state.records = [...map.values()].map((rec) => ({ ...rec, ...calcAvg(courseById(rec.course_id), rec.grades) }));
    }

    function filtered() {
        const q = state.search.toLocaleLowerCase('tr');
        let rows = state.records.filter((r) =>
            (!q || `${r.student_name} ${r.student_number} ${r.course}`.toLocaleLowerCase('tr').includes(q)) &&
            (!state.course || r.course_id === Number(state.course)) &&
            (!state.status || statusOf(r) === state.status)
        );
        const { key, dir } = state.sort;
        rows = [...rows].sort((a, b) => {
            const x = a[key], y = b[key];
            if (key === 'avg') return ((x ?? -1) - (y ?? -1)) * dir;
            return String(x ?? '').localeCompare(String(y ?? ''), 'tr', { numeric: true }) * dir;
        });
        return rows;
    }

    function gradeClass(g) {
        if (g === null || g === undefined) return 'g-none';
        if (g >= 85) return 'g-a';
        if (g >= 70) return 'g-b';
        if (g >= PASS) return 'g-c';
        return 'g-f';
    }

    function examChips(rec) {
        const c = courseById(rec.course_id);
        if (!c) return '';
        return `<div class="chips">${c.assessments.map((a) => {
            const g = rec.grades[a.id];
            const has = g !== undefined && g !== null;
            return `<span class="chip ${has ? '' : 'chip-empty'}" title="${esc(a.name)} · ${pct(a.weight)}"><em>${esc(a.name)}</em><b>${has ? g : '—'}</b></span>`;
        }).join('')}</div>`;
    }

    function renderTable() {
        const rows = filtered();
        $('#listCount').textContent = rows.length;
        $$('th[data-sort]').forEach((th) => {
            th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
            th.dataset.dir = state.sort.dir > 0 ? 'asc' : 'desc';
        });
        if (!rows.length) {
            $('#tableBody').innerHTML = `<tr><td colspan="6" class="empty">${state.records.length ? 'Aramanla eşleşen kayıt yok.' : 'Henüz not girilmemiş.'}</td></tr>`;
            return;
        }
        $('#tableBody').innerHTML = rows.map((r) => `
            <tr class="${r.is_own ? 'own' : ''}">
                <td><div class="name-cell"><span class="mini-avatar">${esc((r.student_name || '?')[0])}</span><span class="name-text"><span>${esc(r.student_name)}${r.is_own ? '<span class="tag">Sen</span>' : ''}</span><small class="mono">${esc(r.student_number || 'Numara yok')}</small></span></div></td>
                <td>${esc(r.course)}</td>
                <td>${examChips(r)}</td>
                <td><div class="grade-cell"><strong>${fmt(r.avg)}</strong><span class="bar"><span class="${gradeClass(r.avg)}" style="width:${r.avg || 0}%"></span></span></div></td>
                <td>
  ${statusBadge(r)} ${letterBadge(r.avg)}
  ${!r.complete ? `<button class="btn btn-ghost btn-icon sm" data-target="${esc(r.key)}" title="Hedef not hesapla">🎯</button>` : ''}
</td>
                ${isTeacher() ? `<td class="actions">
                    <button class="btn btn-ghost btn-icon sm" data-edit="${esc(r.key)}" title="Notları düzenle">${ICON_EDIT}</button>
                    <button class="btn btn-ghost btn-icon sm danger" data-delete="${esc(r.key)}" title="Bu dersin notlarını sil">${ICON_DEL}</button>
                </td>` : ''}
            </tr>`).join('');
    }

    function renderStats() {
        const recs = state.records.filter((r) => r.avg !== null);
        $('#statTotal').textContent = new Set(state.records.map((r) => r.student_key)).size;
        if (!recs.length) {
            $('#statAvg').textContent = '0';
            $('#statTop').textContent = '-';
            $('#statTopName').textContent = '';
            $('#statPass').textContent = '-';
            $('#statPassNote').textContent = '';
            return;
        }
        const avg = recs.reduce((s, r) => s + r.avg, 0) / recs.length;
        const top = recs.reduce((m, r) => (r.avg > m.avg ? r : m), recs[0]);
        $('#statAvg').textContent = fmt(avg);
        $('#statTop').textContent = fmt(top.avg);
        $('#statTopName').textContent = `${top.student_name} · ${top.course}`;
        const done = recs.filter((r) => r.complete);
        $('#statPass').textContent = done.length ? `${Math.round((done.filter((r) => r.avg >= PASS).length / done.length) * 100)}%` : '-';
        $('#statPassNote').textContent = done.length ? `${done.length} tamamlanan ders` : 'Tamamlanan ders yok';
    }

    function renderFilters() {
        const sel = $('#courseFilter');
        if (state.course && !courseById(state.course)) state.course = '';
        sel.innerHTML = '<option value="">Tüm dersler</option>' +
            state.courses.map((c) => `<option value="${c.id}" ${String(c.id) === String(state.course) ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    }

    function renderMine() {
        if (isTeacher()) return;
        const mine = state.records.filter((r) => r.is_own);
        const box = $('#myGrades');
        if (!mine.length) {
            box.innerHTML = `<div class="empty-card">Henüz sana not girilmemiş.</div>`;
            $('#myAvg').textContent = '';
            return;
        }
        const withAvg = mine.filter((r) => r.avg !== null);
        $('#myAvg').textContent = withAvg.length ? `Genel ortalaman: ${fmt(withAvg.reduce((s, r) => s + r.avg, 0) / withAvg.length)}` : '';
        box.innerHTML = mine.map((r) => {
            const c = courseById(r.course_id);
            return `
            <div class="my-card">
                <div class="my-card-head"><small>${esc(r.course)}</small><span>${statusBadge(r)} ${letterBadge(r.avg)}</span></div>
                <strong class="${gradeClass(r.avg)}-text">${fmt(r.avg)}</strong>
                <span class="muted small">${r.complete ? 'Dönem ortalaması' : `Kısmi ortalama · ${r.done}/${r.total} sınav`}</span>
                <ul class="exam-list">${(c ? c.assessments : []).map((a) => {
                    const g = r.grades[a.id];
                    return `<li><span>${esc(a.name)} <em>${pct(a.weight)}</em></span><b>${g ?? '—'}</b></li>`;
                }).join('')}</ul>
            </div>`;
        }).join('');
    }

    function renderCharts() {
        if (!window.Chart) return;
        Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
        Chart.defaults.color = '#64748b';
        const recs = state.records.filter((r) => r.avg !== null);
        const bins = [0, 0, 0, 0];
        recs.forEach((r) => { bins[r.avg >= 85 ? 0 : r.avg >= 70 ? 1 : r.avg >= PASS ? 2 : 3]++; });

        state.charts.dist?.destroy();
        state.charts.dist = new Chart($('#distChart'), {
            type: 'doughnut',
            data: {
                labels: ['85-100 Pekiyi', '70-84 İyi', '50-69 Orta', '0-49 Kaldı'],
                datasets: [{ data: bins, backgroundColor: ['#ec4899', '#10b981', '#f59e0b', '#ef4444'], borderWidth: 0, hoverOffset: 6 }]
            },
            options: {
                maintainAspectRatio: false,
                cutout: '68%',
                plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } } }
            }
        });

        const groups = {};
        recs.forEach((r) => {
            (groups[r.course] ||= { t: 0, n: 0 });
            groups[r.course].t += r.avg; groups[r.course].n++;
        });
        const labels = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'tr'));
        const avgs = labels.map((l) => +(groups[l].t / groups[l].n).toFixed(1));

        state.charts.course?.destroy();
        state.charts.course = new Chart($('#courseChart'), {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    label: 'Ortalama',
                    data: avgs,
                    backgroundColor: avgs.map((v) => (v >= PASS ? 'rgba(236,72,153,.85)' : 'rgba(239,68,68,.85)')),
                    borderRadius: 8,
                    maxBarThickness: 26
                }]
            },
            options: {
                indexAxis: 'y',
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { min: 0, max: 100, grid: { color: '#eef2f7' } },
                    y: { grid: { display: false } }
                }
            }
        });
    }

    function renderAll() {
        renderFilters();
        renderStats();
        renderTable();
        renderMine();
        renderCharts();
    }

    /* ---------------- Filtre / sıralama ---------------- */
    $('#searchInput').addEventListener('input', (e) => { state.search = e.target.value.trim(); renderTable(); });
    $('#courseFilter').addEventListener('change', (e) => { state.course = e.target.value; renderTable(); });
    $('#statusFilter').addEventListener('change', (e) => { state.status = e.target.value; renderTable(); });
    $$('th[data-sort]').forEach((th) => th.addEventListener('click', () => {
        const key = th.dataset.sort;
        state.sort = { key, dir: state.sort.key === key ? -state.sort.dir : 1 };
        renderTable();
    }));
    $('#refreshBtn').addEventListener('click', loadData);

    /* ---------------- Öğrenci seçici (öğretmen) ---------------- */
    // Yalnızca sisteme öğrenci olarak kayıt olmuş hesaplar seçilebilir; öğretmen öğrenci oluşturamaz.
    const picker = { list: [], picked: null, active: -1, items: [] };

    async function loadStudents() {
        if (!isTeacher()) return;
        const { data, error } = await sb.rpc('list_students');
        if (error) { toast(errText(error), 'error'); return; }
        picker.list = (data || []).map((s) => ({ id: s.id, number: s.student_number, name: s.student_name, email: s.email }));
        if (!$('#studentMenu').hidden) renderStudentMenu();
    }

    function norm(s) { return String(s || '').toLocaleLowerCase('tr'); }

    function renderStudentMenu() {
        const q = norm($('#fStudent').value.trim());
        const matches = picker.list.filter((s) => !q || norm(`${s.name} ${s.number || ''} ${s.email || ''}`).includes(q)).slice(0, 50);
        picker.items = matches;
        if (picker.active >= matches.length) picker.active = matches.length - 1;
        $('#studentMenu').innerHTML = matches.length
            ? matches.map((s, i) => `
                <li role="option" class="combo-item ${i === picker.active ? 'active' : ''}" data-i="${i}">
                    <span class="mini-avatar">${esc((s.name || '?')[0])}</span>
                    <span class="combo-text"><strong>${esc(s.name)}</strong><small>${s.number ? esc(s.number) + ' · ' : ''}${esc(s.email || '')}</small></span>
                </li>`).join('')
            : `<li class="combo-empty">${picker.list.length
                ? 'Eşleşen öğrenci yok.'
                : 'Henüz kayıtlı öğrenci yok. Öğrenciler “Kayıt Ol” ya da “Google ile devam et” ile hesap açıp öğrenci rolünü seçtiğinde burada görünür.'}</li>`;
    }

    function openStudentMenu() {
        if (picker.picked) return;
        picker.active = -1;
        renderStudentMenu();
        $('#studentMenu').hidden = false;
        $('#fStudent').setAttribute('aria-expanded', 'true');
    }
    function closeStudentMenu() {
        $('#studentMenu').hidden = true;
        $('#fStudent').setAttribute('aria-expanded', 'false');
    }

    function pickStudent(s, focusNext = true) {
        closeStudentMenu();
        picker.picked = s;
        $('#fStudent').value = s.number ? `${s.name} · ${s.number}` : s.name;
        $('#fStudent').readOnly = true;
        $('#studentCombo').classList.add('picked');
        $('#studentClear').hidden = false;
        renderExamGrid();
        if (focusNext) (($('#fCourse').value && $('#examGrid input')) || $('#fCourse')).focus();
    }

    function clearStudent(focus = true) {
        picker.picked = null;
        $('#fStudent').value = '';
        $('#fStudent').readOnly = false;
        $('#studentCombo').classList.remove('picked');
        $('#studentClear').hidden = true;
        renderExamGrid();
        if (focus) $('#fStudent').focus();
    }

    $('#fStudent').addEventListener('focus', openStudentMenu);
    $('#fStudent').addEventListener('click', openStudentMenu);
    $('#fStudent').addEventListener('input', () => {
        picker.active = 0;
        renderStudentMenu();
        $('#studentMenu').hidden = false;
    });
    $('#fStudent').addEventListener('keydown', (e) => {
        if (picker.picked) {
            if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); clearStudent(); }
            return;
        }
        const menuOpen = !$('#studentMenu').hidden;
        const n = picker.items.length;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!menuOpen) return openStudentMenu();
            if (!n) return;
            picker.active = (picker.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
            renderStudentMenu();
            $('#studentMenu .active')?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter' && menuOpen) {
            e.preventDefault();
            if (n) pickStudent(picker.items[picker.active >= 0 ? picker.active : 0]);
        } else if (e.key === 'Escape') {
            closeStudentMenu();
        }
    });
    $('#studentMenu').addEventListener('mousedown', (e) => {
        const li = e.target.closest('[data-i]');
        if (!li) return;
        e.preventDefault();
        pickStudent(picker.items[Number(li.dataset.i)]);
    });
    $('#studentClear').addEventListener('click', () => clearStudent());
    document.addEventListener('mousedown', (e) => {
        if (!e.target.closest('#studentCombo')) closeStudentMenu();
    });

    /* ---------------- Not girişi: seçilen öğrenci + ders için tüm sınavlar ---------------- */
    function renderCourseSelect() {
        const sel = $('#fCourse');
        const cur = sel.value;
        sel.innerHTML = '<option value="">Ders seç…</option>' +
            state.courses.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
        if (courseById(cur)) sel.value = cur;
    }

    function existingGrades(studentId, courseId) {
        const out = {};
        state.rows.forEach((r) => {
            if (r.student_id === studentId && r.course_id === Number(courseId)) out[r.assessment_id] = r.grade;
        });
        return out;
    }

    function renderExamGrid() {
        if (!isTeacher()) return;
        const box = $('#examGrid');
        if (!state.courses.length) {
            box.innerHTML = `<div class="exam-hint">Henüz ders yok. Not girebilmek için önce <button type="button" class="link" data-open-courses>ders ve sınavlarını ekle</button>.</div>`;
            return;
        }
        const course = courseById($('#fCourse').value);
        if (!picker.picked || !course) {
            box.innerHTML = `<div class="exam-hint">${!picker.picked ? 'Öğrenci' : 'Ders'} seçince o dersin sınavları (Vize, Final…) burada açılır.</div>`;
            return;
        }
        const existing = existingGrades(picker.picked.id, course.id);
        const hasAny = Object.keys(existing).length > 0;
        box.innerHTML = `
            <div class="exam-inputs">
                ${course.assessments.map((a) => `
                    <div class="field">
                        <label for="ex${a.id}">${esc(a.name)} <span class="weight">${pct(a.weight)}</span></label>
                        <input id="ex${a.id}" data-aid="${a.id}" type="number" min="0" max="100" step="1" placeholder="—" value="${existing[a.id] ?? ''}">
                    </div>`).join('')}
            </div>
            <div class="exam-foot">
                <div class="exam-avg"><small>Dönem ortalaması</small><strong id="exAvg">-</strong><span id="exAvgNote" class="muted small"></span></div>
                <button type="submit" class="btn btn-primary"><svg viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></svg>${hasAny ? 'Notları güncelle' : 'Notları kaydet'}</button>
            </div>`;
        updateExamAvg();
    }

    function readExamInputs() {
        const course = courseById($('#fCourse').value);
        const grades = {};
        let invalid = null;
        $$('#examGrid input[data-aid]').forEach((inp) => {
            const v = inp.value.trim();
            if (v === '') return;
            const g = readGrade(v);
            if (g === null) invalid = inp;
            else grades[inp.dataset.aid] = g;
        });
        return { course, grades, invalid };
    }

    function updateExamAvg() {
        const { course, grades } = readExamInputs();
        if (!course || !$('#exAvg')) return;
        const r = calcAvg(course, grades);
        $('#exAvg').textContent = fmt(r.avg);
        $('#exAvg').className = `${gradeClass(r.avg)}-text`;
        $('#exAvgNote').textContent = r.avg === null ? '' : r.complete ? (r.avg >= PASS ? 'Geçti' : 'Kaldı') : `Kısmi · ${r.done}/${r.total} sınav`;
    }

    $('#fCourse').addEventListener('change', () => {
        renderExamGrid();
        $('#examGrid input')?.focus();
    });
    $('#examGrid').addEventListener('input', updateExamAvg);
    document.addEventListener('click', (e) => {
        if (e.target.closest('[data-open-courses]')) openCourseManager();
    });
    $('#coursesBtn').addEventListener('click', () => openCourseManager());

    function readGrade(v) {
        const g = Number(v);
        return v !== '' && Number.isInteger(g) && g >= 0 && g <= 100 ? g : null;
    }

    $('#gradeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const s = picker.picked;
        if (!s) { $('#fStudent').focus(); return toast('Önce listeden bir öğrenci seç.', 'error'); }
        const { course, grades, invalid } = readExamInputs();
        if (!course) { $('#fCourse').focus(); return toast('Bir ders seç.', 'error'); }
        if (invalid) { invalid.focus(); return toast('Notlar 0-100 arasında tam sayı olmalı.', 'error'); }
        const existing = existingGrades(s.id, course.id);
        if (!Object.keys(grades).length && !Object.keys(existing).length) return toast('En az bir sınav notu gir.', 'error');
        const items = course.assessments.map((a) => ({ assessment_id: a.id, grade: grades[a.id] ?? null }));
        const btn = e.submitter || $('#examGrid button[type="submit"]');
        setBusy(btn, true, 'Kaydediliyor…');
        const { error } = await sb.rpc('save_student_grades', { p_student: s.id, p_course: course.id, p_items: items });
        setBusy(btn, false);
        if (error) return toast(errText(error), 'error');
        toast(`${s.name} — ${course.name} notları kaydedildi.`, 'success');
        await loadData();
    });

    $('#tableBody').addEventListener('click', async (e) => {
        const editBtn = e.target.closest('[data-edit]');
        const delBtn = e.target.closest('[data-delete]');
        if (editBtn) editRecord(editBtn.dataset.edit);
        if (delBtn) deleteRecord(delBtn.dataset.delete);
    });

    // Tablodaki "düzenle": öğrenci ve dersi not giriş formuna yükler.
    function editRecord(key) {
        const r = state.records.find((x) => x.key === key);
        if (!r || !r.student_id) return;
        const s = picker.list.find((x) => x.id === r.student_id) || { id: r.student_id, name: r.student_name, number: r.student_number || null };
        $('#fCourse').value = String(r.course_id);
        pickStudent(s, false);
        $('#addPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(() => $('#examGrid input')?.focus(), 350);
    }

    async function deleteRecord(key) {
        const r = state.records.find((x) => x.key === key);
        if (!r) return;
        const course = courseById(r.course_id);
        const ok = await confirmDialog('Notları sil', `${r.student_name} öğrencisinin ${r.course} dersindeki tüm sınav notları kalıcı olarak silinecek.`, 'Sil', true);
        if (!ok) return;
        const items = (course ? course.assessments : []).map((a) => ({ assessment_id: a.id, grade: null }));
        const { error } = await sb.rpc('save_student_grades', { p_student: r.student_id, p_course: r.course_id, p_items: items });
        if (error) return toast(errText(error), 'error');
        toast('Notlar silindi.', 'success');
        loadData();
    }

    /* ---------------- Ders ve sınav yönetimi (öğretmen) ---------------- */
    const QUICK_EXAMS = ['Vize', 'Final', 'Uygulama', 'Proje', 'Ödev', 'Quiz'];

    function openCourseManager() {
        const cm = { mode: 'list', draft: null, confirmDelete: false };

        const total = () => cm.draft.items.reduce((s, it) => s + (Number(it.weight) || 0), 0);

        function renderList(body) {
            body.innerHTML = `
                <form id="cmNew" class="cm-new">
                    <input id="cmNewName" placeholder="Yeni ders adı (ör. Matematik)" autocomplete="off">
                    <button class="btn btn-primary"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Ders ekle</button>
                </form>
                <div class="cm-list">
                    ${state.courses.length ? state.courses.map((c) => `
                        <div class="cm-item">
                            <div class="cm-item-text">
                                <strong>${esc(c.name)}</strong>
                                <small>${c.assessments.map((a) => `${esc(a.name)} ${pct(a.weight)}`).join(' · ')}</small>
                            </div>
                            <button type="button" class="btn btn-ghost sm-btn" data-cm-edit="${c.id}">${ICON_EDIT}Düzenle</button>
                        </div>`).join('') : '<div class="empty-card">Henüz ders yok. Yukarıdan ilk dersini ekle.</div>'}
                </div>`;
            body.querySelector('#cmNew').addEventListener('submit', (e) => {
                e.preventDefault();
                const name = body.querySelector('#cmNewName').value.trim().replace(/\s+/g, ' ');
                if (!name) return toast('Ders adını yaz.', 'error');
                if (state.courses.some((c) => norm(c.name) === norm(name))) return toast(`"${name}" adında bir ders zaten var.`, 'error');
                cm.draft = { id: null, name, items: [{ id: null, name: 'Vize', weight: 40 }, { id: null, name: 'Final', weight: 60 }], removed: 0 };
                cm.mode = 'edit';
                render();
            });
            body.querySelectorAll('[data-cm-edit]').forEach((b) => b.addEventListener('click', () => {
                const c = courseById(b.dataset.cmEdit);
                cm.draft = { id: c.id, name: c.name, items: c.assessments.map((a) => ({ id: a.id, name: a.name, weight: a.weight })), removed: 0 };
                cm.mode = 'edit';
                cm.confirmDelete = false;
                render();
            }));
            setTimeout(() => body.querySelector('#cmNewName')?.focus(), 30);
        }

        function renderTotal(body) {
            const t = Math.round(total() * 100) / 100;
            const ok = Math.abs(t - 100) < 0.001;
            const el = body.querySelector('#cmTotal');
            el.className = `cm-total ${ok ? 'ok' : 'bad'}`;
            el.innerHTML = ok ? `Toplam ${pct(t)} ✓` : `Toplam ${pct(t)} — yüzdelerin toplamı %100 olmalı (${t < 100 ? `%${+(100 - t).toFixed(2)} eksik` : `%${+(t - 100).toFixed(2)} fazla`})`;
            body.querySelector('#cmSave').disabled = !ok;
            const used = new Set(cm.draft.items.map((it) => norm(it.name.trim())));
            body.querySelectorAll('[data-cm-add]').forEach((b) => { b.disabled = used.has(norm(b.dataset.cmAdd)); });
        }

        function renderEdit(body) {
            const d = cm.draft;
            const gradeCount = d.id ? state.rows.filter((r) => r.course_id === d.id).length : 0;
            body.innerHTML = `
                <div class="field"><label for="cmName">Ders adı</label><input id="cmName" value="${esc(d.name)}"></div>
                <span class="label">Sınavlar ve not yüzdeleri</span>
                <div class="cm-rows">
                    ${d.items.map((it, i) => `
                        <div class="cm-row">
                            <input class="cm-iname" data-i="${i}" value="${esc(it.name)}" placeholder="Sınav adı">
                            <div class="cm-pct"><span>%</span><input class="cm-iweight" data-i="${i}" type="number" min="0.01" max="100" step="any" value="${it.weight}" placeholder="0"></div>
                            <button type="button" class="btn btn-ghost btn-icon sm danger" data-cm-del="${i}" title="Sınavı kaldır" ${d.items.length < 2 ? 'disabled' : ''}>${ICON_DEL}</button>
                        </div>`).join('')}
                </div>
                <div class="cm-quick">
                    <span class="muted small">Sınav ekle:</span>
                    ${QUICK_EXAMS.map((n) => `<button type="button" class="chip-btn" data-cm-add="${n}">+ ${n}</button>`).join('')}
                    <button type="button" class="chip-btn" data-cm-add="">+ Diğer</button>
                </div>
                <div id="cmTotal" class="cm-total"></div>
                ${d.removed ? '<p class="cm-warn">Kaldırdığın sınavların girilmiş notları da silinecek.</p>' : ''}
                <div class="modal-actions cm-actions">
                    ${d.id ? (cm.confirmDelete
                        ? `<button type="button" class="btn btn-danger" id="cmDeleteYes">Evet, dersi ve ${gradeCount} notu sil</button>`
                        : '<button type="button" class="btn btn-ghost danger-text" id="cmDelete">Dersi sil</button>') : ''}
                    <span class="spacer"></span>
                    <button type="button" class="btn btn-ghost" id="cmBack">Geri</button>
                    <button type="button" class="btn btn-primary" id="cmSave">Kaydet</button>
                </div>`;

            body.querySelector('#cmName').addEventListener('input', (e) => { d.name = e.target.value; });
            body.querySelectorAll('.cm-iname').forEach((inp) => inp.addEventListener('input', () => { d.items[inp.dataset.i].name = inp.value; renderTotal(body); }));
            body.querySelectorAll('.cm-iweight').forEach((inp) => inp.addEventListener('input', () => { d.items[inp.dataset.i].weight = inp.value; renderTotal(body); }));
            body.querySelectorAll('[data-cm-del]').forEach((b) => b.addEventListener('click', () => {
                const [it] = d.items.splice(Number(b.dataset.cmDel), 1);
                if (it.id) d.removed++;
                render();
            }));
            body.querySelectorAll('[data-cm-add]').forEach((b) => b.addEventListener('click', () => {
                const rest = Math.max(0, Math.round((100 - total()) * 100) / 100);
                d.items.push({ id: null, name: b.dataset.cmAdd, weight: rest || '' });
                render();
                const inputs = body.querySelectorAll(b.dataset.cmAdd ? '.cm-iweight' : '.cm-iname');
                inputs[inputs.length - 1]?.focus();
            }));
            body.querySelector('#cmBack').addEventListener('click', () => { cm.mode = 'list'; render(); });
            body.querySelector('#cmDelete')?.addEventListener('click', () => { cm.confirmDelete = true; render(); });
            body.querySelector('#cmDeleteYes')?.addEventListener('click', async (e) => {
                setBusy(e.currentTarget, true, 'Siliniyor…');
                const { error } = await sb.from('courses').delete().eq('id', d.id);
                if (error) { setBusy(e.currentTarget, false); return toast(errText(error), 'error'); }
                toast(`${d.name} dersi silindi.`, 'success');
                await loadData();
                cm.mode = 'list';
                render();
            });
            body.querySelector('#cmSave').addEventListener('click', async (e) => {
                const name = d.name.trim().replace(/\s+/g, ' ');
                if (!name) return toast('Ders adını yaz.', 'error');
                if (d.items.some((it) => !it.name.trim())) return toast('Sınav adları boş olamaz.', 'error');
                const btn = e.currentTarget;
                setBusy(btn, true, 'Kaydediliyor…');
                const { error } = await sb.rpc('save_course', {
                    p_id: d.id,
                    p_name: name,
                    p_items: d.items.map((it) => ({ id: it.id, name: it.name.trim(), weight: Number(it.weight) }))
                });
                setBusy(btn, false);
                if (error) return toast(errText(error), 'error');
                toast(`${name} kaydedildi.`, 'success');
                await loadData();
                cm.mode = 'list';
                render();
            });
            renderTotal(body);
        }

        function render() {
            const body = $('#modalBody');
            if (!body) return;
            $('#modalTitle').textContent = cm.mode === 'list' ? 'Dersler ve sınavlar' : (cm.draft.id ? 'Dersi düzenle' : 'Yeni ders');
            if (cm.mode === 'list') renderList(body); else renderEdit(body);
        }

        openModal('Dersler ve sınavlar', '', () => render(), true);
    }

    $('#exportBtn').addEventListener('click', () => {
        const rows = filtered();
        if (!rows.length) return toast('Dışa aktarılacak kayıt yok.', 'error');
        const head = ['Öğrenci No', 'Ad Soyad', 'Ders', 'Sınav notları', 'Ortalama', 'Durum'];
        const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
        const csv = [head, ...rows.map((r) => {
            const c = courseById(r.course_id);
            const exams = (c ? c.assessments : []).map((a) => `${a.name} (${pct(a.weight)}): ${r.grades[a.id] ?? '-'}`).join(' | ');
            return [r.student_number, r.student_name, r.course, exams, fmt(r.avg), STATUS[statusOf(r)][1]];
        })].map((line) => line.map(cell).join(';')).join('\r\n');
        const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: `ogrenci-notlari-${new Date().toISOString().slice(0, 10)}.csv` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    /* ---------------- Başlat ---------------- */
    setAuthMode('login');

    // Supabase'in kendi kilidiyle çakışmaması için oturum olaylarını bir sonraki tick'te işle.
    sb.auth.onAuthStateChange((event, session) => {
        setTimeout(() => {
            if (event === 'PASSWORD_RECOVERY') { handleSession(session).then(askNewPassword); return; }
            if (event === 'SIGNED_OUT') { state.user = null; state.profile = null; show('viewAuth'); return; }
            if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'USER_UPDATED') handleSession(session);
        }, 0);
    });

    // OAuth dönüşünde hata varsa göster
    const params = new URLSearchParams(window.location.search + window.location.hash.replace(/^#/, '&'));
    if (params.get('error_description')) {
        toast(errText(new Error(params.get('error_description'))), 'error');
        history.replaceState(null, '', redirectUrl());
    }
})();
// Eksik sınavları olan bir derste hedef ortalamaya ulaşmak için gereken notu hesaplar
function neededForTarget(rec, targetAvg) {
  let earned = 0;
  let remainingWeight = 0;

  (rec.exams || []).forEach((ex) => {
    const w = Number(ex.weight) > 1 ? Number(ex.weight) / 100 : Number(ex.weight);
    const hasScore = ex.score !== null && ex.score !== undefined && ex.score !== '' && !Number.isNaN(Number(ex.score));
    if (hasScore) {
      earned += Number(ex.score) * w;
    } else {
      remainingWeight += w;
    }
  });

  if (remainingWeight <= 0) return null; // Tüm sınavlar girilmiş
  return (targetAvg - earned) / remainingWeight;
}

function formatNeeded(val) {
  if (val === null) return '<span class="muted">-</span>';
  if (val <= 0) return '<span style="color:var(--green);font-weight:600">Zaten garanti</span>';
  if (val > 100) return `<span style="color:var(--red);font-weight:600">Ulaşılamaz (${val.toFixed(1)})</span>`;
  return `<strong>${val.toFixed(1)}</strong>`;
}

function openTargetModal(rec) {
  const targets = [
    { label: 'AA (4.00)', avg: 90 },
    { label: 'BA (3.50)', avg: 85 },
    { label: 'BB (3.00)', avg: 80 },
    { label: 'CB (2.50)', avg: 70 },
    { label: 'CC (2.00)', avg: 60 },
    { label: 'DC (1.50)', avg: 55 },
    { label: 'DD (1.00 - Geçme)', avg: 50 },
  ];

  const rowsHtml = targets.map((t) => {
    const needed = neededForTarget(rec, t.avg);
    return `
      <tr>
        <td>${t.label} <span class="muted">(${t.avg})</span></td>
        <td style="text-align:right">${formatNeeded(needed)}</td>
      </tr>`;
  }).join('');

  $('#modalTitle').textContent = `🎯 Hedef Not: ${rec.course}`;
  $('#modalBody').innerHTML = `
    <p class="muted" style="margin-bottom:12px">
      ${esc(rec.student_name)} — Kalan sınav(lar)dan hedef ortalamaya ulaşmak için gereken en düşük not:
    </p>
    <table style="width:100%;border-collapse:collapse;margin-bottom:14px">
      <thead>
        <tr>
          <th style="text-align:left;padding:6px 0;border-bottom:1px solid var(--border)">Hedef Harf Notu</th>
          <th style="text-align:right;padding:6px 0;border-bottom:1px solid var(--border)">Gereken Not</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="display:flex;gap:8px;align-items:center;padding-top:10px;border-top:1px solid var(--border)">
      <label for="customTargetInput" style="font-size:.9rem;white-space:nowrap">Özel hedef:</label>
      <input id="customTargetInput" type="number" min="0" max="100" step="1" placeholder="Örn: 75" style="width:90px">
      <span id="customTargetResult" style="margin-left:auto;font-size:.92rem"></span>
    </div>
  `;

  $('#modal').hidden = false;

  const input = $('#customTargetInput');
  const out = $('#customTargetResult');
  input.addEventListener('input', () => {
    const val = Number(input.value);
    if (!input.value || Number.isNaN(val)) {
      out.innerHTML = '';
      return;
    }
    out.innerHTML = formatNeeded(neededForTarget(rec, val));
  });
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-target]');
  if (!btn) return;
  const rec = state.records.find((r) => r.key === btn.dataset.target);
  if (rec) openTargetModal(rec);
});
