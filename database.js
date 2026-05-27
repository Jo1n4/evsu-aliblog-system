import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, collection } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const appId = typeof __app_id !== 'undefined' ? __app_id : 'evsu-oc-aliblog-default';
const rawFirebaseConfig = typeof __firebase_config !== 'undefined' ? __firebase_config : null;

const firebaseConfig = rawFirebaseConfig ? JSON.parse(rawFirebaseConfig) : {
    apiKey: "mock-api-key-prevent-error",
    authDomain: "evsu-oc-aliblog.firebaseapp.com",
    projectId: "evsu-oc-aliblog",
    storageBucket: "evsu-oc-aliblog.appspot.com",
    messagingSenderId: "12345678",
    appId: "1:12345:web:12345"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

const logsCollectionRef = collection(db, 'artifacts', appId, 'public', 'data', 'logs');
const studentsCollectionRef = collection(db, 'artifacts', appId, 'public', 'data', 'students');

const defaultStudents = {
    '2024-00001': { name: "Mark Anthony Labastida", dept: "College of Information Technology" },
    '2024-00002': { name: "Sophia Marie Perez", dept: "College of Engineering" },
    '2024-00003': { name: "John Lloyd Cabigon", dept: "College of Education" },
    '2024-00004': { name: "Alyssa Jane Alvez", dept: "College of Hospitality Management" }
};

export { appId, db, auth, logsCollectionRef, studentsCollectionRef, defaultStudents };