import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, setDoc, addDoc, updateDoc, getDoc, getDocs, onSnapshot, collection, query, where } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

// Environment IDs
const appId = typeof __app_id !== 'undefined' ? __app_id : 'evsu-oc-aliblog-default';
const rawFirebaseConfig = typeof __firebase_config !== 'undefined' ? __firebase_config : null;

// Firestore Configuration parameters
const firebaseConfig = rawFirebaseConfig ? JSON.parse(rawFirebaseConfig) : {
    apiKey: "mock-api-key-prevent-error",
    authDomain: "evsu-oc-aliblog.firebaseapp.com",
    projectId: "evsu-oc-aliblog",
    storageBucket: "evsu-oc-aliblog.appspot.com",
    messagingSenderId: "12345678",
    appId: "1:12345:web:12345"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

// RULE 1: Standard compliant paths for public read/write events
const logsCollectionRef = collection(db, 'artifacts', appId, 'public', 'data', 'logs');
const studentsCollectionRef = collection(db, 'artifacts', appId, 'public', 'data', 'students');

// Main State Databases
let studentSisDatabase = {};
let attendanceLogs = [];
let currentLogAction = "Time-In";
let activeView = "student";
let currentUser = null;

// EVSU Core Demo Student Dataset
const defaultStudents = {
    '2024-00001': { name: "Mark Anthony Labastida", dept: "College of Information Technology" },
    '2024-00002': { name: "Sophia Marie Perez", dept: "College of Engineering" },
    '2024-00003': { name: "John Lloyd Cabigon", dept: "College of Education" },
    '2024-00004': { name: "Alyssa Jane Alvez", dept: "College of Hospitality Management" }
};

// Initialize Secure Authorization Module (RULE 3 compliance)
async function initializeAuth() {
    try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
            await signInWithCustomToken(auth, __initial_auth_token);
        } else {
            await signInAnonymously(auth);
        }
    } catch (err) {
        console.error("Authentication handshake delayed. Enabling local demo backup state.", err);
        document.getElementById('db-status-text').innerText = "Offline Simulator Mode";
        document.getElementById('db-status-badge').className = "flex items-center gap-1.5 bg-amber-950 px-2.5 py-1 rounded-md border border-amber-800 text-[10px] text-amber-400 font-bold uppercase";
        studentSisDatabase = { ...defaultStudents };
        currentUser = { offline: true };
        logIntegrationActivity("Offline mode enabled. Local sandbox logging active.");
        syncStateNumbers();
        renderLogs();
    }
}

// Realtime sync pipeline for Firestore (RULE 3 guard protection)
function startRealtimeDatabaseSync() {
    if (!auth.currentUser) return;
    document.getElementById('db-status-text').innerText = "Cloud Synced";
    document.getElementById('db-status-badge').className = "flex items-center gap-1 bg-green-950 px-2.5 py-1 rounded-md border border-green-800 text-[10px] text-green-400 font-bold uppercase";
    logIntegrationActivity("Firebase Firestore cloud transactions pipe established.");

    const qStudents = query(studentsCollectionRef);
    onSnapshot(qStudents, (snapshot) => {
        const tempStudents = {};
        snapshot.forEach((docSnapshot) => {
            const data = docSnapshot.data();
            tempStudents[docSnapshot.id] = {
                name: data.name,
                dept: data.dept
            };
        });

        if (Object.keys(tempStudents).length === 0) {
            studentSisDatabase = { ...defaultStudents };
            Object.entries(defaultStudents).forEach(async ([id, info]) => {
                const docRef = doc(db, 'artifacts', appId, 'public', 'data', 'students', id);
                await setDoc(docRef, info);
            });
            logIntegrationActivity(`SIS API Sync: Default local identities initialized for Firestore seed.`);
        } else {
            studentSisDatabase = tempStudents;
            logIntegrationActivity(`SIS API Sync: Cached ${Object.keys(tempStudents).length} identities from Firestore.`);
        }
    }, (error) => {
        console.error("Error reading student profiles: ", error);
    });

    const qLogs = query(logsCollectionRef);
    onSnapshot(qLogs, (snapshot) => {
        const tempLogs = [];
        snapshot.forEach((docSnapshot) => {
            const data = docSnapshot.data();
            tempLogs.push({
                docId: docSnapshot.id,
                ...data
            });
        });
        tempLogs.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        attendanceLogs = tempLogs;
        renderLogs();
        syncStateNumbers();
        logIntegrationActivity(`CloudSync: Updated ${attendanceLogs.length} active logs in real-time.`);
    }, (error) => {
        console.error("Error listening to logs updates: ", error);
    });
}

async function processSystemLogging(studentId, purpose, actionType) {
    const isOfflineMode = !auth.currentUser && currentUser?.offline;
    if (!auth.currentUser && !isOfflineMode) {
        showToast("Connection Interrupted", "Establishing authentication with database tunnels...", "error");
        return false;
    }

    if (!studentId) {
        showToast("System Mismatch", "Provide a student credentials ID number.", "error");
        return false;
    }

    const identity = studentSisDatabase[studentId];
    if (!identity) {
        showToast("SIS Authentication Failed", `ID ${studentId} not verified in SIS Registers.`, "error");
        logIntegrationActivity(`SIS Verification Fail: Access blocked for ID: ${studentId}`);
        triggerSmartSimulatorUpdate("GET /sis/student/" + studentId, {
            status: 404,
            error: "Student Identity Not Found",
            solution: "Create student registration file in SIS beforehand."
        }, "404 Not Found");
        return false;
    }

    const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const localDocId = `local-${studentId}-${Date.now()}`;

    if (isOfflineMode) {
        if (actionType === "Time-In") {
            const existingActive = attendanceLogs.find(log => log.id === studentId && log.status === "Inside");
            if (existingActive) {
                showToast("Access Override Triggered", `${identity.name} has already logged a pending Time-In session.`, "error");
                return false;
            }

            const newLog = {
                docId: localDocId,
                id: studentId,
                name: identity.name,
                dept: identity.dept,
                purpose,
                timeIn: formattedTime,
                timeOut: "-- : --",
                status: "Inside",
                timestamp: Date.now()
            };
            attendanceLogs.unshift(newLog);
            showToast("Attendance Saved", `Time-In noted for ${identity.name}!`, "success");
            logIntegrationActivity(`Offline Simulator: logged Time-In for ${studentId}.`);
            renderLogs();
            syncStateNumbers();
            triggerSMSNotification(identity.name, "Time-In", purpose);
            return true;
        }

        const activeLog = attendanceLogs.find(log => log.id === studentId && log.status === "Inside");
        if (!activeLog) {
            showToast("Session Mismatch", `No current active entry logged for student ID: ${studentId}`, "error");
            return false;
        }

        activeLog.timeOut = formattedTime;
        activeLog.status = "Timed Out";
        showToast("Log Updated", `Time-Out noted for ${identity.name}.`, "info");
        logIntegrationActivity(`Offline Simulator: logged Time-Out for ${studentId}.`);
        renderLogs();
        syncStateNumbers();
        triggerSMSNotification(identity.name, "Time-Out", purpose);
        return true;
    }

    triggerSmartSimulatorUpdate("GET /sis/student/" + studentId, {
        status: 200,
        message: "Identity Verified successfully via Aliblog SIS API",
        data: {
            id: studentId,
            name: identity.name,
            department: identity.dept,
            verificationStatus: "Verified Approved"
        }
    }, "200 OK");

    if (actionType === "Time-In") {
        const existingActive = attendanceLogs.find(log => log.id === studentId && log.status === "Inside");
        if (existingActive) {
            showToast("Access Override Triggered", `${identity.name} has already logged a pending Time-In session.`, "error");
            return false;
        }

        try {
            await addDoc(logsCollectionRef, {
                id: studentId,
                name: identity.name,
                dept: identity.dept,
                purpose: purpose,
                timeIn: formattedTime,
                timeOut: "-- : --",
                status: "Inside",
                timestamp: Date.now()
            });
            showToast("Attendance Saved", `Time-In noted for ${identity.name}!`, "success");
            logIntegrationActivity(`Cloud Firestore: logged Time-In for ${studentId}.`);
            triggerSMSNotification(identity.name, "Time-In", purpose);
        } catch (error) {
            console.error("Save anomaly inside logs: ", error);
        }
    } else {
        const activeLog = attendanceLogs.find(log => log.id === studentId && log.status === "Inside");
        if (!activeLog) {
            showToast("Session Mismatch", `No current active entry logged for student ID: ${studentId}`, "error");
            return false;
        }

        try {
            const logDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'logs', activeLog.docId);
            await updateDoc(logDocRef, {
                timeOut: formattedTime,
                status: "Timed Out"
            });
            showToast("Log Updated", `Time-Out noted for ${identity.name}.`, "info");
            logIntegrationActivity(`Cloud Firestore: logged Time-Out for ${studentId}.`);
            triggerSMSNotification(identity.name, "Time-Out", purpose);
        } catch (error) {
            console.error("Session logout error: ", error);
        }
    }
    return true;
}

async function handleNewRegistration(event) {
    event.preventDefault();
    const idVal = document.getElementById('reg-id').value.trim();
    const nameVal = document.getElementById('reg-name').value.trim();
    const deptVal = document.getElementById('reg-dept').value;

    if (!idVal || !nameVal) {
        showToast("Invalid Input", "Provide both an EVSU ID and full student name.", "error");
        return;
    }

    try {
        // If in offline simulator mode, persist to the local in-memory cache
        if (!auth.currentUser && currentUser && currentUser.offline) {
            studentSisDatabase[idVal] = { name: nameVal, dept: deptVal };
            showToast("SIS Register (Local)", `${nameVal} added to local SIS cache as ${idVal}`, "success");
            logIntegrationActivity(`SIS Local: Enrolled new student profile ${idVal} (offline mode).`);
        } else {
            const studentDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'students', idVal);
            await setDoc(studentDocRef, {
                name: nameVal,
                dept: deptVal
            });
            showToast("SIS Register Success", `${nameVal} enrolled under registry ID: ${idVal}`, "success");
            logIntegrationActivity(`SIS API Sync: Enrolled new student profile ${idVal}`);
        }

        // Common UI updates after registration
        closeRegistrationModal();
        document.getElementById('student-id').value = idVal;
        document.getElementById('generator-id-input').value = idVal;
        updateGeneratedQR();
    } catch (error) {
        console.error("Student profile sync error: ", error);
        showToast("Save failure", "Could not complete SIS registration.", "error");
    }
}

async function forceAdminTimeOut(docId, studentId) {
    const formattedTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (!auth.currentUser && currentUser?.offline) {
        const localLog = attendanceLogs.find(log => log.docId === docId);
        if (localLog) {
            localLog.timeOut = formattedTime;
            localLog.status = "Timed Out";
            renderLogs();
            syncStateNumbers();
            showToast("System Force Out Complete", `Librarian forced check-out override for Student ID: ${studentId}`, "info");
            logIntegrationActivity(`Offline ADMIN OVERRIDE: Log Out event dispatched for ID ${studentId}.`);
        }
        return;
    }

    if (!auth.currentUser) return;
    try {
        const logDocRef = doc(db, 'artifacts', appId, 'public', 'data', 'logs', docId);
        await updateDoc(logDocRef, {
            timeOut: formattedTime,
            status: "Timed Out"
        });
        showToast("System Force Out Complete", `Librarian forced check-out override for Student ID: ${studentId}`, "info");
        logIntegrationActivity(`ADMIN OVERRIDE: Log Out event dispatched for ID ${studentId}.`);
    } catch (error) {
        console.error("Override session log update fail: ", error);
    }
}

function renderLogs() {
    const studentBody = document.getElementById('student-live-logs-body');
    const adminBody = document.getElementById('admin-logs-body');
    studentBody.innerHTML = "";
    adminBody.innerHTML = "";

    if (attendanceLogs.length === 0) {
        const emptyRow = `<tr><td colspan="7" class="p-6 text-center text-slate-400 font-medium">No system logbooks recorded today.</td></tr>`;
        studentBody.innerHTML = emptyRow;
        adminBody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-slate-400 font-medium">No logs in system.</td></tr>`;
        return;
    }

    attendanceLogs.forEach((log) => {
        const statusClass = log.status === "Inside"
            ? "bg-green-100 text-green-800 font-bold border border-green-200"
            : "bg-slate-100 text-slate-600 font-medium border border-slate-200";

        const studentRow = `
            <tr class="hover:bg-slate-50 transition-colors border-b border-slate-100">
                <td class="p-4 font-mono font-bold text-slate-900">${log.id}</td>
                <td class="p-4 font-semibold text-slate-800">${log.name}</td>
                <td class="p-4 text-slate-500">${log.dept}</td>
                <td class="p-4">
                    <span class="bg-blue-50 text-blue-800 px-2 py-0.5 rounded-md font-medium text-[10px] border border-blue-100">${log.purpose}</span>
                </td>
                <td class="p-4 text-slate-600 font-medium">${log.timeIn}</td>
                <td class="p-4 text-slate-600 font-medium">${log.timeOut}</td>
                <td class="p-4">
                    <span class="px-2.5 py-0.5 rounded-full text-[10px] ${statusClass}">${log.status}</span>
                </td>
            </tr>
        `;
        studentBody.innerHTML += studentRow;

        const actionButton = log.status === "Inside"
            ? `<button data-docid="${log.docId}" data-id="${log.id}" class="btn-force-out px-2 py-1 text-[10px] font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 rounded shadow-sm transition-all flex items-center gap-1"><i class="fa-solid fa-right-from-bracket"></i> Force Out</button>`
            : `<span class="text-[10px] text-slate-400 italic font-mono">Completed</span>`;

        const adminRow = `
            <tr class="hover:bg-slate-50 transition-colors border-b border-slate-100">
                <td class="p-4">
                    <div class="font-bold text-slate-900 text-xs">${log.name}</div>
                    <div class="text-[10px] text-slate-400 font-mono mt-0.5">${log.id}</div>
                </td>
                <td class="p-4 text-slate-500 text-xs">${log.dept}</td>
                <td class="p-4">
                    <span class="bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded text-[10px] font-medium border border-slate-200">${log.purpose}</span>
                </td>
                <td class="p-4 text-slate-600 font-mono font-medium">${log.timeIn}</td>
                <td class="p-4 text-slate-600 font-mono font-medium">${log.timeOut}</td>
                <td class="p-4">${actionButton}</td>
            </tr>
        `;
        adminBody.innerHTML += adminRow;
    });

    document.querySelectorAll('.btn-force-out').forEach(btn => {
        btn.addEventListener('click', () => {
            const docId = btn.getAttribute('data-docid');
            const studentId = btn.getAttribute('data-id');
            forceAdminTimeOut(docId, studentId);
        });
    });
}

function filterAdminLogs() {
    const searchInput = document.getElementById('admin-search-input').value.toLowerCase();
    const deptFilter = document.getElementById('admin-filter-dept').value;
    const statusFilter = document.getElementById('admin-filter-status').value;
    const adminBody = document.getElementById('admin-logs-body');
    adminBody.innerHTML = "";

    const filtered = attendanceLogs.filter(log => {
        const matchesSearch = log.name.toLowerCase().includes(searchInput) || log.id.toLowerCase().includes(searchInput);
        const matchesDept = deptFilter === "all" || log.dept === deptFilter;
        let matchesStatus = true;
        if (statusFilter !== "all") {
            matchesStatus = log.status === statusFilter;
        }
        return matchesSearch && matchesDept && matchesStatus;
    });

    if (filtered.length === 0) {
        adminBody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-slate-400">No logs match the selected filter configuration.</td></tr>`;
        return;
    }

    filtered.forEach(log => {
        const actionButton = log.status === "Inside"
            ? `<button data-docid="${log.docId}" data-id="${log.id}" class="btn-force-out px-2 py-1 text-[10px] font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 rounded transition-all"><i class="fa-solid fa-right-from-bracket"></i> Force Out</button>`
            : `<span class="text-[10px] text-slate-400 italic font-mono">Completed</span>`;

        const row = `
            <tr class="hover:bg-slate-50 transition-colors border-b border-slate-100">
                <td class="p-4">
                    <div class="font-bold text-slate-900 text-xs">${log.name}</div>
                    <div class="text-[10px] text-slate-400 font-mono mt-0.5">${log.id}</div>
                </td>
                <td class="p-4 text-slate-500 text-xs">${log.dept}</td>
                <td class="p-4">
                    <span class="bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded text-[10px] font-medium border border-slate-200">${log.purpose}</span>
                </td>
                <td class="p-4 text-slate-600 font-mono font-medium">${log.timeIn}</td>
                <td class="p-4 text-slate-600 font-mono font-medium">${log.timeOut}</td>
                <td class="p-4">${actionButton}</td>
            </tr>
        `;
        adminBody.innerHTML += row;
    });

    document.querySelectorAll('.btn-force-out').forEach(btn => {
        btn.addEventListener('click', () => {
            const docId = btn.getAttribute('data-docid');
            const studentId = btn.getAttribute('data-id');
            forceAdminTimeOut(docId, studentId);
        });
    });
}

function syncStateNumbers() {
    const insideCount = attendanceLogs.filter(log => log.status === "Inside").length;
    const totalCount = attendanceLogs.length;
    document.getElementById('student-inside-count').innerText = insideCount;
    document.getElementById('log-count-active').innerText = insideCount;
    document.getElementById('log-count-total').innerText = totalCount;
    document.getElementById('stat-active').innerText = insideCount;
    document.getElementById('stat-total').innerText = totalCount;
    document.getElementById('report-preview-total').innerText = totalCount;
}

function updateClock() {
    const now = new Date();
    const timeString = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateString = now.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    document.getElementById('live-timer').innerText = `${dateString} | ${timeString}`;
}

function setLogAction(action) {
    currentLogAction = action;
    const inBtn = document.getElementById('action-timein');
    const outBtn = document.getElementById('action-timeout');
    if (action === "Time-In") {
        inBtn.className = "py-1.5 text-xs font-bold rounded-md bg-white text-slate-900 shadow-sm transition-all duration-150";
        outBtn.className = "py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition-all duration-150";
    } else {
        outBtn.className = "py-1.5 text-xs font-bold rounded-md bg-white text-slate-900 shadow-sm transition-all duration-150";
        inBtn.className = "py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition-all duration-150";
    }
}

function switchView(targetRole) {
    activeView = targetRole;
    const studentContainer = document.getElementById('student-view-container');
    const adminContainer = document.getElementById('admin-view-container');
    const apiContainer = document.getElementById('api-view-container');
    const studentBtn = document.getElementById('toggle-student-view');
    const adminBtn = document.getElementById('toggle-admin-view');
    const apiBtn = document.getElementById('toggle-api-view');
    studentContainer.classList.add('hidden');
    adminContainer.classList.add('hidden');
    apiContainer.classList.add('hidden');
    studentBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-red-200 rounded-md transition-all duration-200 hover:text-white flex items-center gap-1";
    adminBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-red-200 rounded-md transition-all duration-200 hover:text-white flex items-center gap-1";
    apiBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-red-200 rounded-md transition-all duration-200 hover:text-white flex items-center gap-1";
    if (targetRole === 'student') {
        studentContainer.classList.remove('hidden');
        studentBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-md transition-all duration-200 bg-yellow-500 text-red-950 shadow-sm flex items-center gap-1";
        showToast("Portal View Switched", "Student Portal Active. Clock check-ins ready.", "info");
    } else if (targetRole === 'admin') {
        adminContainer.classList.remove('hidden');
        adminBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-md transition-all duration-200 bg-yellow-500 text-red-950 shadow-sm flex items-center gap-1";
        showToast("Librarian Hub Active", "Librarian controls and system analytics synced.", "success");
    } else {
        apiContainer.classList.remove('hidden');
        apiBtn.className = "px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-md transition-all duration-200 bg-yellow-500 text-red-950 shadow-sm flex items-center gap-1";
        showToast("API Sandbox Loaded", "Developer API explorer, mock templates, and hardware test triggers active.", "info");
    }
    renderLogs();
}

function triggerScannerUIFlash(studentId) {
    const flash = document.getElementById('scan-flash');
    const successView = document.getElementById('scanner-view-success');
    const idleView = document.getElementById('scanner-view-idle');
    const title = document.getElementById('scan-success-title');
    const details = document.getElementById('scan-success-detail');
    flash.classList.remove('hidden');
    flash.style.opacity = "1";
    playSimpleBeep();
    setTimeout(() => {
        flash.style.opacity = "0";
        setTimeout(() => flash.classList.add('hidden'), 200);
    }, 100);
    const sisProfile = studentSisDatabase[studentId];
    if (sisProfile) {
        const isCurrentlyInside = attendanceLogs.some(log => log.id === studentId && log.status === "Inside");
        const resolvedAction = isCurrentlyInside ? "Time-Out" : "Time-In";
        title.innerText = "Access Authorized";
        title.className = "text-sm font-bold text-white";
        details.innerText = `${sisProfile.name} successfully recognized. Sending log write...`;
        successView.classList.remove('hidden');
        idleView.classList.add('hidden');
        setTimeout(async () => {
            await processSystemLogging(studentId, "Self-Study", resolvedAction);
            successView.classList.add('hidden');
            idleView.classList.remove('hidden');
        }, 1800);
    } else {
        title.innerText = "Access Blocked";
        title.className = "text-sm font-bold text-red-400";
        details.innerText = `ID Code ${studentId} mismatch inside SIS registers.`;
        successView.classList.remove('hidden');
        idleView.classList.add('hidden');
        setTimeout(() => {
            successView.classList.add('hidden');
            idleView.classList.remove('hidden');
            showToast("Authentication Denied", "Check student registry file or register new student.", "error");
        }, 1800);
    }
}

function playSimpleBeep() {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.type = "sine";
        oscillator.frequency.value = 1350;
        gainNode.gain.setValueAtTime(0.12, audioCtx.currentTime);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.12);
    } catch (e) {
    }
}

function updateGeneratedQR() {
    const inputVal = document.getElementById('generator-id-input').value.trim();
    const tag = document.getElementById('generated-badge-tag');
    const qrImg = document.getElementById('qr-img');
    if (inputVal) {
        tag.innerText = `ID: ${inputVal}`;
        qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(inputVal)}`;
    } else {
        tag.innerText = "ID: 2024-00001";
        qrImg.src = "https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=2024-00001";
    }
}

function printMockQR() {
    const idValue = document.getElementById('generator-id-input').value.trim() || "2024-00001";
    const qrImg = document.getElementById('qr-img');
    const src = qrImg ? qrImg.src : null;
    if (!src) {
        showToast("QR Not Found", "No QR image available to download.", "error");
        return;
    }

    // Try fetching the image as a blob and force download; fallback to opening the image in a new tab
    (async () => {
        try {
            const res = await fetch(src, { mode: 'cors' });
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${idValue}-qr.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            showToast("QR Downloaded", `QR image for ${idValue} downloaded.`, "success");
            logIntegrationActivity(`PrintService: Downloaded QR for ID: ${idValue}.`);
        } catch (e) {
            // Fallback: open image in new tab so mobile users can long-press to save
            const a = document.createElement('a');
            a.href = src;
            a.target = '_blank';
            document.body.appendChild(a);
            a.click();
            a.remove();
            showToast("Download Started", "If download didn't start, long-press the image to save it.", "info");
            logIntegrationActivity(`PrintService: Fallback opened QR image for ID: ${idValue}.`);
        }
    })();
}

function scanCurrentGeneratedQR() {
    const inputVal = document.getElementById('generator-id-input').value.trim();
    if (!inputVal) {
        showToast("Pass Data Blank", "Type standard credentials in generator input first.", "error");
        return;
    }
    triggerScannerUIFlash(inputVal);
}

function logIntegrationActivity(logMsg) {
    const logBox = document.getElementById('integration-log-list');
    const timestamp = new Date().toTimeString().split(' ')[0];
    const newLogDiv = document.createElement('div');
    newLogDiv.innerText = `[${timestamp}] ${logMsg}`;
    logBox.prepend(newLogDiv);
}

function triggerSMSNotification(studentName, actionType, purpose) {
    const virtualMsg = `EVSU-OC ALIBLOG: Student ${studentName} successfully logged a ${actionType} at our Library. Purpose: ${purpose}. [SHA-256 Validated]`;
    document.getElementById('virtual-phone-bubble').innerText = virtualMsg;
    logIntegrationActivity(`SMS Gateway: Dispatched SMS transmission notification for ${studentName}.`);
}

function triggerSmartSimulatorUpdate(requestHeader, responseJSON, statusText) {
    const requestDetails = document.getElementById('api-request-details');
    const responseJson = document.getElementById('api-response-json');
    const badge = document.getElementById('api-response-status');
    const terminal = document.getElementById('api-response-terminal');

    requestDetails.innerText = `${requestHeader} HTTP/1.1\nHost: evsu-oc.edu\nAccept: application/json\nUser-Agent: EVSU-Aliblog-Client-v1`;
    responseJson.innerText = JSON.stringify(responseJSON, null, 2);
    badge.innerText = `STATUS: ${statusText}`;

    requestDetails.classList.remove('api-terminal-panel-success', 'api-terminal-panel-warning', 'api-terminal-panel-error');
    responseJson.classList.remove('api-terminal-panel-success', 'api-terminal-panel-warning', 'api-terminal-panel-error');
    terminal.classList.remove('api-terminal-success', 'api-terminal-warning', 'api-terminal-error');

    if (statusText.includes("200") || statusText.includes("202")) {
        badge.className = "px-2 py-0.5 text-[9px] font-bold font-mono bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded";
        requestDetails.classList.add('api-terminal-panel-success');
        responseJson.classList.add('api-terminal-panel-success');
        terminal.classList.add('api-terminal-success');
    } else if (statusText.includes("404") || statusText.includes("403")) {
        badge.className = "px-2 py-0.5 text-[9px] font-bold font-mono bg-amber-500/20 text-amber-400 border border-amber-500/30 rounded";
        requestDetails.classList.add('api-terminal-panel-warning');
        responseJson.classList.add('api-terminal-panel-warning');
        terminal.classList.add('api-terminal-warning');
    } else {
        badge.className = "px-2 py-0.5 text-[9px] font-bold font-mono bg-red-500/20 text-red-400 border border-red-500/30 rounded";
        requestDetails.classList.add('api-terminal-panel-error');
        responseJson.classList.add('api-terminal-panel-error');
        terminal.classList.add('api-terminal-error');
    }
}

function handleManualSandboxAPI(type) {
    if (type === 'SIS') {
        const queryId = document.getElementById('api-verify-id').value.trim();
        const profile = studentSisDatabase[queryId];
        if (profile) {
            triggerSmartSimulatorUpdate("GET /sis/student/" + queryId, {
                status: 200,
                message: "Identity Verified successfully via Aliblog SIS API",
                data: {
                    id: queryId,
                    name: profile.name,
                    department: profile.dept,
                    verificationStatus: "Verified Approved"
                }
            }, "200 OK");
            showToast("API Sandbox Return", `SIS Query returned 200 OK for Student ID: ${queryId}`, "success");
        } else {
            triggerSmartSimulatorUpdate("GET /sis/student/" + queryId, {
                status: 404,
                error: "Identity Not Found in EVSU Student registers.",
                solution: "Make sure credentials exist in database registry."
            }, "404 Not Found");
            showToast("API Sandbox Return", `SIS Query returned 404 Not Found for Student ID: ${queryId}`, "error");
        }
    } else if (type === 'GATE') {
        const state = document.getElementById('api-gate-state').value;
        if (state === 'RELEASE') {
            triggerSmartSimulatorUpdate("POST /security/gate-release", {
                status: 200,
                latchState: "UNLOCKED",
                solenoidVoltage: "12V",
                duration: "5000ms",
                indicatorLight: "GREEN",
                systemResponse: "Turnstile cylinder released. Entry event logged."
            }, "200 OK");
            showToast("Security Access Release", "Simulated turnstile signal unlocked successfully.", "success");
            logIntegrationActivity("SecurityGate Sync: Auth terminal latch unlocked.");
        } else if (state === 'LOCK') {
            triggerSmartSimulatorUpdate("POST /security/gate-release", {
                status: 200,
                latchState: "LOCKED",
                solenoidVoltage: "0V",
                duration: "0ms",
                indicatorLight: "RED",
                systemResponse: "Cylinder locked. Entrance authorization pending."
            }, "200 OK");
            showToast("Turnstile Cylinders Locked", "Simulated terminal returned lock confirmation.", "info");
        } else {
            triggerSmartSimulatorUpdate("POST /security/gate-release", {
                status: 403,
                error: "Override Signal FORBIDDEN",
                latchState: "EMERGENCY_BLOCKED",
                solenoidVoltage: "0V",
                indicatorLight: "FLASHING_RED",
                alarmState: "TRIGGERED_ACTIVE",
                action: "Dispatched warning beacon to security station."
            }, "403 Forbidden");
            showToast("Gate Alarm Signal Dispatched", "Simulated emergency alarm locked all escape lines.", "error");
        }
    } else {
        const smsPhone = document.getElementById('api-sms-phone').value;
        const smsStudent = document.getElementById('api-sms-student').value;
        const smsMsg = document.getElementById('api-sms-message').value;
        triggerSmartSimulatorUpdate("POST /notifications/sms", {
            status: 202,
            queueState: "ACCEPTED",
            recipient: smsPhone,
            carrierDetails: "Smart Communication Systems PH",
            timestamp: Date.now(),
            metadata: {
                studentTarget: smsStudent,
                characterCount: smsMsg.length
            }
        }, "202 Accepted");
        document.getElementById('virtual-phone-bubble').innerText = smsMsg;
        showToast("Simulated SMS Dispatched", `Notification sent to virtual telephone carrier ${smsPhone}`, "success");
    }
}

function openRegistrationModal() {
    document.getElementById('register-modal').classList.remove('hidden');
}

function closeRegistrationModal() {
    document.getElementById('register-modal').classList.add('hidden');
}

function openExportModal() {
    document.getElementById('report-modal').classList.remove('hidden');
}

function closeExportModal() {
    document.getElementById('report-modal').classList.add('hidden');
}

function buildAttendanceReportRows() {
    return attendanceLogs.map((log) => ({
        id: log.id,
        name: log.name,
        department: log.dept,
        purpose: log.purpose,
        timeIn: log.timeIn,
        timeOut: log.timeOut,
        status: log.status
    }));
}

function downloadBlob(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

function exportAttendanceCSV(scope) {
    const rows = buildAttendanceReportRows();
    const header = [
        'Student ID',
        'Full Name',
        'Department / College',
        'Purpose of Visit',
        'Time In',
        'Time Out',
        'Status'
    ];
    const csvLines = [];
    csvLines.push(`Report Scope: ${scope}`);
    csvLines.push(`Generated: ${new Date().toLocaleString()}`);
    csvLines.push('');
    csvLines.push(header.join(','));
    rows.forEach((row) => {
        const safe = (value) => `"${String(value).replace(/"/g, '""')}"`;
        csvLines.push([
            safe(row.id),
            safe(row.name),
            safe(row.department),
            safe(row.purpose),
            safe(row.timeIn),
            safe(row.timeOut),
            safe(row.status)
        ].join(','));
    });
    const fileName = `EVSU-OC_Attendance_Report_${new Date().toISOString().slice(0,10)}.csv`;
    downloadBlob(csvLines.join('\n'), fileName, 'text/csv;charset=utf-8;');
    return true;
}

function exportAttendancePDF(scope) {
    const rows = buildAttendanceReportRows();
    const jsPDFFactory = window.jspdf?.jsPDF || window.jspdf?.default?.jsPDF;
    if (!jsPDFFactory) {
        showToast('PDF Library Missing', 'The PDF export library is not available right now.', 'error');
        return false;
    }

    try {
        const doc = new jsPDFFactory({ unit: 'pt', format: 'letter' });
        const margin = 40;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(14);
        doc.text('EVSU-OC Library Attendance Report', margin, 50);
        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.text(`Scope: ${scope}`, margin, 70);
        doc.text(`Generated: ${new Date().toLocaleString()}`, margin, 86);

        const tableHeader = ['Student ID', 'Full Name', 'Department', 'Purpose', 'Time In', 'Time Out', 'Status'];
        let cursorY = 110;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.text(tableHeader.join(' | '), margin, cursorY);
        cursorY += 14;
        doc.setFont('helvetica', 'normal');

        rows.forEach((row) => {
            const line = [row.id, row.name, row.department, row.purpose, row.timeIn, row.timeOut, row.status].join(' | ');
            const wrapped = doc.splitTextToSize(line, 520);
            wrapped.forEach((chunk) => {
                if (cursorY > 740) {
                    doc.addPage();
                    cursorY = 50;
                }
                doc.text(chunk, margin, cursorY);
                cursorY += 13;
            });
        });

        const pdfName = `EVSU-OC_Attendance_Report_${new Date().toISOString().slice(0,10)}.pdf`;
        doc.save(pdfName);
        return true;
    } catch (error) {
        console.error('PDF generation failed:', error);
        showToast('Export Failed', 'Unable to generate PDF. Please try CSV instead.', 'error');
        return false;
    }
}

function executeReportGeneration() {
    const format = document.getElementById('report-format').value;
    const scope = document.getElementById('report-scope').value;

    if (attendanceLogs.length === 0) {
        showToast('No Records', 'There are no attendance logs available to export.', 'error');
        return;
    }

    const isExported = format === 'CSV'
        ? exportAttendanceCSV(scope)
        : exportAttendancePDF(scope);

    if (isExported) {
        showToast('Report Exported', `Your ${format} attendance report is downloading now.`, 'success');
        logIntegrationActivity(`ReportService: Downloaded ${format} attendance report for ${scope}.`);
        closeExportModal();
    }
}

function showToast(title, message, type = "success") {
    const toast = document.getElementById('system-toast');
    const toastTitle = document.getElementById('toast-title');
    const toastMsg = document.getElementById('toast-msg');
    const iconWrapper = document.getElementById('toast-icon-wrapper');
    const icon = document.getElementById('toast-icon');
    toastTitle.innerText = title;
    toastMsg.innerText = message;
    iconWrapper.className = "p-2 rounded-lg";
    if (type === "success") {
        iconWrapper.classList.add("bg-green-500/20", "text-green-400");
        icon.className = "fa-solid fa-circle-check text-lg";
    } else if (type === "error") {
        iconWrapper.classList.add("bg-red-500/20", "text-red-400");
        icon.className = "fa-solid fa-triangle-exclamation text-lg";
    } else {
        iconWrapper.classList.add("bg-blue-500/20", "text-blue-400");
        icon.className = "fa-solid fa-circle-info text-lg";
    }
    toast.classList.remove('hidden');
    toast.classList.remove('translate-y-2');
    toast.classList.add('translate-y-0');
    setTimeout(closeToast, 4200);
}

function closeToast() {
    const toast = document.getElementById('system-toast');
    if (toast) {
        toast.classList.add('translate-y-2');
        setTimeout(() => toast.classList.add('hidden'), 300);
    }
}

window.addEventListener('load', async () => {
    setInterval(updateClock, 1000);
    updateClock();
    document.getElementById('action-timein').addEventListener('click', () => setLogAction('Time-In'));
    document.getElementById('action-timeout').addEventListener('click', () => setLogAction('Time-Out'));
    document.getElementById('toggle-student-view').addEventListener('click', () => switchView('student'));
    document.getElementById('toggle-admin-view').addEventListener('click', () => switchView('admin'));
    document.getElementById('toggle-api-view').addEventListener('click', () => switchView('api'));
    document.getElementById('btn-open-register').addEventListener('click', openRegistrationModal);
    document.getElementById('btn-close-register').addEventListener('click', closeRegistrationModal);
    document.getElementById('btn-open-export').addEventListener('click', openExportModal);
    document.getElementById('btn-close-export').addEventListener('click', closeExportModal);
    document.getElementById('btn-cancel-export').addEventListener('click', closeExportModal);
    document.getElementById('register-form').addEventListener('submit', handleNewRegistration);
    document.getElementById('btn-execute-export').addEventListener('click', executeReportGeneration);
    document.getElementById('btn-print-qr').addEventListener('click', printMockQR);
    document.getElementById('btn-scan-qr').addEventListener('click', scanCurrentGeneratedQR);
    document.getElementById('toast-close-btn').addEventListener('click', closeToast);
    document.getElementById('btn-trigger-alarm').addEventListener('click', () => {
        showToast("Security Override Release", "Sending 12V pulse to release lock solenoids on turnstiles.", "success");
        logIntegrationActivity("SecurityGate: unlock latch signal pulse sent.");
    });
    document.getElementById('btn-sync-alerts').addEventListener('click', () => {
        showToast("Carrier Alerts Synchronized", "SMS and mail dispatcher networks are healthy.", "success");
        logIntegrationActivity("SMS Gateway: Synced alerts log parameters.");
    });
    document.getElementById('btn-run-sis-api').addEventListener('click', () => handleManualSandboxAPI('SIS'));
    document.getElementById('btn-run-gate-api').addEventListener('click', () => handleManualSandboxAPI('GATE'));
    document.getElementById('btn-run-sms-api').addEventListener('click', () => handleManualSandboxAPI('SMS'));
    document.getElementById('scan-btn-1').addEventListener('click', () => triggerScannerUIFlash('2024-00001'));
    document.getElementById('scan-btn-2').addEventListener('click', () => triggerScannerUIFlash('2024-00002'));
    document.getElementById('generator-id-input').addEventListener('keyup', updateGeneratedQR);
    document.getElementById('admin-search-input').addEventListener('keyup', filterAdminLogs);
    document.getElementById('admin-filter-dept').addEventListener('change', filterAdminLogs);
    document.getElementById('admin-filter-status').addEventListener('change', filterAdminLogs);
    document.getElementById('logbook-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const idInput = document.getElementById('student-id');
        const purposeInput = document.getElementById('visit-purpose');
        const success = await processSystemLogging(idInput.value.trim(), purposeInput.value, currentLogAction);
        if (success) {
            idInput.value = "";
        }
    });
    await initializeAuth();
    onAuthStateChanged(auth, (user) => {
        if (user) {
            currentUser = user;
            startRealtimeDatabaseSync();
        }
    });
});
