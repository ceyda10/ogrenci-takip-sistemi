const SUPABASE_URL = 'https://xwzaefzcpwgnffxhmyvh.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_-6JJZDcxf_CeYRF4WERESw_RJVsZ6EB';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
// 1. Başlangıç Verileri ve localStorage Kontrolü
let students = JSON.parse(localStorage.getItem('students')) || [
    { id: 1, number: "20250101", name: "Ceyda", course: "Web Tasarımı", grade: 95 },
    { id: 2, number: "20250102", name: "Deniz", course: "Algoritma", grade: 90 },
    { id: 3, number: "20250103", name: "Seda", course: "İstatistik", grade: 70 },
    { id: 4, number: "20250104", name: "Atahan", course: "Veri Tabanı", grade: 65 }
];

// HTML Elementlerini Seçme
const studentForm = document.getElementById('studentForm');
const studentTableBody = document.getElementById('studentTableBody');
const searchInput = document.getElementById('searchInput');
const totalStudentsEl = document.getElementById('totalStudents');
const averageGradeEl = document.getElementById('averageGrade');
const highestGradeEl = document.getElementById('highestGrade');

let gradeChart; // Chart.js grafiğini tutacak değişken
let courseChart;
// 2. Sayfa Yüklendiğinde Sistemi Başlat
document.addEventListener('DOMContentLoaded', () => {
    renderAll();
});

// Tüm ekranı güncelleyen ana fonksiyon
function renderAll(filteredStudents = students) {
    renderTable(filteredStudents);
    updateStats();
    updateChart();
    updateCourseChart();
    localStorage.setItem('students', JSON.stringify(students));
}
// Giriş yapan kullanıcının kendi satırı olup olmadığını kontrol eder
function isOwnRecord(student, currentUser) {
    if (!currentUser) return false;
    // Öğrenci numarası eşleşiyorsa (örneğin girişte numara girildiyse veya kullanıcı adı numaraysa)
    if (currentUser.number && student.number && String(currentUser.number).trim() === String(student.number).trim()) {
        return true;
    }
    if (currentUser.name && student.number && String(currentUser.name).trim() === String(student.number).trim()) {
        return true;
    }
    // İsim eşleşiyorsa (Google ile girişte ad soyad geldiğinde)
    if (currentUser.name && student.name) {
        const userName = currentUser.name.trim().toLowerCase();
        const studentName = student.name.trim().toLowerCase();
        return userName === studentName || userName.startsWith(studentName) || studentName.startsWith(userName);
    }
    return false;
}

// İsim maskeleme (Hoca veya öğrencinin kendi satırıysa açık, diğerleri "C**** K****")
function formatStudentName(student, currentUser) {
    if (currentUser.role !== 'Öğrenci' && currentUser.role !== 'student') {
        return student.name;
    }
    if (isOwnRecord(student, currentUser)) {
        return `${student.name} <span style="color:#ec4899; font-weight:600;">(Siz)</span>`;
    }
    return student.name
        .trim()
        .split(/\s+/)
        .map(part => part.charAt(0).toUpperCase() + '****')
        .join(' ');
}

// Numara maskeleme (Hoca veya öğrencinin kendi satırıysa açık, diğerleri "2****")
function formatStudentNumber(student, currentUser) {
    if (!student.number) return '-';
    if (currentUser.role !== 'Öğrenci' && currentUser.role !== 'student') {
        return student.number;
    }
    if (isOwnRecord(student, currentUser)) {
        return student.number;
    }
    return String(student.number).trim().charAt(0) + '****';
}
// 3. Tabloyu Oluşturma
function renderTable(data) {
    studentTableBody.innerHTML = '';

    if (data.length === 0) {
        studentTableBody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Kayıtlı öğrenci bulunamadı.</td></tr>';
        return;
    }
const currentUser = JSON.parse(localStorage.getItem('currentUser')) || { role: 'Öğrenci' };
const isTeacher = currentUser.role !== 'Öğrenci' && currentUser.role !== 'student';
    data.forEach(student => {
        const status = student.grade >= 50 ? 'Geçti' : 'Kaldı';
        const statusColor = student.grade >= 50 ? '#16a34a' : '#dc2626';

        const row = document.createElement('tr');
        row.innerHTML = `
        <td>${formatStudentNumber(student, currentUser)}</td>
<td>${formatStudentName(student, currentUser)}</td>
            <td>${student.course}</td>
            <td><strong>${student.grade}</strong></td>
            <td style="color: ${statusColor}; font-weight: 600;">${status}</td>
           <td>
    ${isTeacher ? `
        <button class="edit-btn" onclick="editGrade(${student.id})">Düzenle</button>
        <button class="delete-btn" onclick="deleteStudent(${student.id})">Sil</button>
    ` : '<span style="color:#9ca3af; font-size:0.85rem;">Salt Okunur</span>'}
</td>
        `;
        studentTableBody.appendChild(row);
    });
}

// 4. Özet Kartlarını Güncelleme
function updateStats() {
    totalStudentsEl.textContent = students.length;

    if (students.length === 0) {
        averageGradeEl.textContent = '0';
        highestGradeEl.textContent = '-';
        return;
    }

    const totalGrade = students.reduce((sum, s) => sum + s.grade, 0);
    const avg = (totalGrade / students.length).toFixed(1);
    averageGradeEl.textContent = avg;

    const highest = students.reduce((max, s) => (s.grade > max.grade ? s : max), students[0]);
    const currentUser = JSON.parse(localStorage.getItem('currentUser')) || { role: 'Öğrenci' };
highestGradeEl.innerHTML = `${highest.grade} (${formatStudentName(highest, currentUser)})`;
}
document.getElementById('googleLoginBtn').addEventListener('click', async () => {
    const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo: 'https://ceyda10.github.io/ogrenci-takip-sistemi/'
        }
    });

    if (error) {
        alert('Google ile giriş başlatılamadı: ' + error.message);
    }
});
// 5. Yeni Öğrenci Ekleme
studentForm.addEventListener('submit', (e) => {
    e.preventDefault(); // Sayfanın yenilenmesini engeller
    const number = document.getElementById('studentNumber').value.trim();
    const name = document.getElementById('studentName').value.trim();
    const course = document.getElementById('studentCourse').value.trim();
    const grade = parseInt(document.getElementById('studentGrade').value);

    if (!number || !name || !course || isNaN(grade) || grade < 0 || grade > 100) {
        alert("Lütfen geçerli bilgiler ve 0-100 arası bir not giriniz.");
        return;
    }

    const newStudent = {
        id: Date.now(), // Benzersiz ID oluşturur
        number: number,
        name: name,
        course: course,
        grade: grade
    };

    students.push(newStudent);
    studentForm.reset(); // Formu temizler
    renderAll();
});

// 6. Öğrenci Silme
function deleteStudent(id) {
    students = students.filter(student => student.id !== id);
    renderAll();
}
// Not Düzenleme
function editGrade(id) {
    const student = students.find(s => s.id === id);
    if (!student) return;

    const newGradeInput = prompt(`${student.name} (${student.course}) için yeni notu giriniz (0-100):`, student.grade);
    
    if (newGradeInput === null) return;

    const newGrade = parseInt(newGradeInput);

    if (isNaN(newGrade) || newGrade < 0 || newGrade > 100) {
        alert("Lütfen 0 ile 100 arasında geçerli bir sayı giriniz.");
        return;
    }

    student.grade = newGrade;
    renderAll();
}
// 7. Arama / Filtreleme
searchInput.addEventListener('input', (e) => {
    const searchTerm = e.target.value.toLowerCase();
    const filtered = students.filter(student => 
        student.name.toLowerCase().includes(searchTerm) || 
        student.course.toLowerCase().includes(searchTerm)
    );
    renderTable(filtered);
});

// 8. Chart.js ile Not Dağılımı Grafiği
function updateChart() {
    const ctx = document.getElementById('gradeChart').getContext('2d');

    // Not aralıklarına göre öğrenci sayılarını hesapla
    const ranges = {
        '85-100 (Pekiyi)': 0,
        '70-84 (İyi)': 0,
        '50-69 (Orta)': 0,
        '0-49 (Kaldı)': 0
    };

    students.forEach(s => {
        if (s.grade >= 85) ranges['85-100 (Pekiyi)']++;
        else if (s.grade >= 70) ranges['70-84 (İyi)']++;
        else if (s.grade >= 50) ranges['50-69 (Orta)']++;
        else ranges['0-49 (Kaldı)']++;
    });

    // Eğer önceki grafik varsa yok et (üst üste binmemesi için)
    if (gradeChart) {
        gradeChart.destroy();
    }

    gradeChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: Object.keys(ranges),
            datasets: [{
                label: 'Öğrenci Sayısı',
                data: Object.values(ranges),
                backgroundColor: ['#2563eb', '#16a34a', '#f59e0b', '#ef4444'],
                borderRadius: 6
            }]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { stepSize: 1 }
                }
            }
        }
    });
}
// 9. Derslere Göre Ortalama Grafiği
function updateCourseChart() {
    const ctx = document.getElementById('courseChart').getContext('2d');

    // Öğrencileri derslere göre grupla
    const courseGroups = {};
    students.forEach(s => {
        const courseName = s.course.trim();
        if (!courseGroups[courseName]) {
            courseGroups[courseName] = { total: 0, count: 0 };
        }
        courseGroups[courseName].total += s.grade;
        courseGroups[courseName].count += 1;
    });

    // Her dersin ortalamasını hesapla
    const labels = Object.keys(courseGroups);
    const averages = labels.map(course => 
        (courseGroups[course].total / courseGroups[course].count).toFixed(1)
    );

    if (courseChart) {
        courseChart.destroy();
    }

    courseChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Ders Ortalaması',
                data: averages,
                backgroundColor: '#8b5cf6',
                borderRadius: 6
            }]
        },
        options: {
            responsive: true,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    max: 100
                }
            }
        }
    });
}
// 10. Giriş ve Kayıt Sistemi
let users = JSON.parse(localStorage.getItem('users')) || [
    { username: "hoca", password: "123", role: "teacher" },
    { username: "ogrenci", password: "123", role: "student" }
];
let currentUser = JSON.parse(localStorage.getItem('currentUser')) || null;
let isRegisterMode = false;

const authSection = document.getElementById('authSection');
const mainHeader = document.getElementById('mainHeader');
const mainContent = document.getElementById('mainContent');
const authForm = document.getElementById('authForm');
const authTitle = document.getElementById('authTitle');
const authRole = document.getElementById('authRole');
const authSubmitBtn = document.getElementById('authSubmitBtn');
const toggleAuthMode = document.getElementById('toggleAuthMode');
const userGreeting = document.getElementById('userGreeting');
const logoutBtn = document.getElementById('logoutBtn');
const addStudentSection = document.getElementById('add-student');

// Giriş / Kayıt Modu Geçişi
toggleAuthMode.addEventListener('click', () => {
    isRegisterMode = !isRegisterMode;
    authTitle.textContent = isRegisterMode ? "Kayıt Ol" : "Giriş Yap";
    authSubmitBtn.textContent = isRegisterMode ? "Kayıt Ol" : "Giriş Yap";
    authRole.style.display = isRegisterMode ? "block" : "none";
    toggleAuthMode.textContent = isRegisterMode ? "Giriş Yap" : "Kayıt Ol";
});

// Form Gönderimi (Giriş veya Kayıt)
authForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const username = document.getElementById('authUsername').value.trim();
    const password = document.getElementById('authPassword').value.trim();

    if (isRegisterMode) {
        if (users.some(u => u.username === username)) {
            alert("Bu kullanıcı adı zaten alınmış!");
            return;
        }
        const role = authRole.value;
        const newUser = { username, password, role };
        users.push(newUser);
        localStorage.setItem('users', JSON.stringify(users));
        alert("Kayıt başarılı! Şimdi giriş yapabilirsiniz.");
        toggleAuthMode.click();
        authForm.reset();
    } else {
        const user = users.find(u => u.username === username && u.password === password);
        if (!user) {
            alert("Kullanıcı adı veya şifre hatalı!");
            return;
        }
        currentUser = user;
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        checkAuth();
    }
});

// Çıkış Yapma
logoutBtn.addEventListener('click', async () => {
    await supabaseClient.auth.signOut () ;
    currentUser = null;
    localStorage.removeItem('currentUser');
    checkAuth();
});

// Oturum ve Rol Kontrolü
function checkAuth() {
    if (currentUser) {
        authSection.style.display = "none";
        mainHeader.style.display = "flex";
        mainContent.style.display = "flex";
        
        const roleText = currentUser.role === "teacher" ? "Hoca" : "Öğrenci";
        userGreeting.textContent = `Hoş geldin, ${currentUser.username} (${roleText})`;

        // Öğrenci ise ekleme formunu ve düzenle/sil butonlarını gizle
        addStudentSection.style.display = currentUser.role === "teacher" ? "block" : "none";
        
        const actionButtons = document.querySelectorAll('.edit-btn, .delete-btn:not(#logoutBtn)');
        actionButtons.forEach(btn => {
            btn.style.display = currentUser.role === "teacher" ? "inline-block" : "none";
        });
    } else {
        authSection.style.display = "flex";
        mainHeader.style.display = "none";
        mainContent.style.display = "none";
    }
}

// Sayfa açıldığında oturumu kontrol et
checkAuth();
supabaseClient.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_IN' && session) {
        const googleUser = session.user;
        const displayName = googleUser.user_metadata.full_name || googleUser.email.split('@')[0];
        
        const userObj = {
            username: displayName,
            role: 'Öğrenci' // Google ile girenleri Hoca yapmak istersen burayı 'Hoca' yapabilirsin
        };

        localStorage.setItem('currentUser', JSON.stringify(userObj));
        
        // Mevcut giriş sonrası ekran açma fonksiyonunu çağır
        if (typeof showDashboard === 'function') {
            showDashboard(userObj);
        } else {
            document.getElementById('authContainer').style.display = 'none';
            document.getElementById('mainContent').style.display = 'block';
            document.getElementById('userGreeting').textContent = `Hoş geldin, ${userObj.username} (${userObj.role})`;
        }
    }
});