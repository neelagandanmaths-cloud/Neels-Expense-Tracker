
const API = "";

// =====================================
// LOGIN AND AUTHENTICATION
// =====================================

let authToken = localStorage.getItem("expenseToken") || "";
let currentUser = null;

function authHeaders(extraHeaders = {}) {
    return {
        ...extraHeaders,
        "Authorization": `Bearer ${authToken}`
    };
}

async function apiFetch(url, options = {}) {

    const headers = authHeaders(options.headers || {});

    const response = await fetch(url, {
        ...options,
        headers
    });

    if (response.status === 401) {
        logout();
        throw new Error("Your login has expired. Please log in again.");
    }

    return response;
}

function showLogin() {
    document.getElementById("loginPage").classList.remove("hidden");
    document.getElementById("passwordPage").classList.add("hidden");
    document.getElementById("appPage").classList.add("hidden");
}

function showPasswordPage() {
    document.getElementById("loginPage").classList.add("hidden");
    document.getElementById("passwordPage").classList.remove("hidden");
    document.getElementById("appPage").classList.add("hidden");
}

function showApplication() {
    document.getElementById("loginPage").classList.add("hidden");
    document.getElementById("passwordPage").classList.add("hidden");
    document.getElementById("appPage").classList.remove("hidden");
}

document.getElementById("loginForm").addEventListener("submit", async function(event) {

    event.preventDefault();

    const username = document.getElementById("loginUsername").value.trim();
    const password = document.getElementById("loginPassword").value;

    const message = document.getElementById("loginMessage");

    message.textContent = "Logging in...";

    try {

        const response = await fetch("/auth/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                username: username,
                password: password
            })
        });

        const result = await response.json();

        if (!response.ok) {
            message.textContent = result.detail || "Login failed.";
            return;
        }

        authToken = result.access_token;

        localStorage.setItem("expenseToken", authToken);

        currentUser = {
            username: result.username,
            person: result.person,
            role: result.role
        };

        document.getElementById("loginPassword").value = "";
        message.textContent = "";

        if (result.must_change_password) {
            showPasswordPage();
            return;
        }

        await startApplication();

    } catch (error) {

        message.textContent = "Could not connect to the server.";

        console.error(error);

    }

});


// =====================================
// CHANGE PASSWORD
// =====================================

document.getElementById("passwordForm").addEventListener("submit", async function(event) {

    event.preventDefault();

    const currentPassword = document.getElementById("currentPassword").value;
    const newPassword = document.getElementById("newPassword").value;
    const confirmPassword = document.getElementById("confirmPassword").value;

    if (newPassword !== confirmPassword) {
        alert("New passwords do not match.");
        return;
    }

    if (newPassword.length < 12) {
        alert("Password must contain at least 12 characters.");
        return;
    }

    try {

        const response = await apiFetch("/auth/change-password", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                current_password: currentPassword,
                new_password: newPassword
            })
        });

        const result = await response.json();

        if (response.ok) {

            alert("Password changed successfully. Please log in again.");

            logout();

        } else {

            alert(result.detail || "Could not change password.");

        }

    } catch (error) {

        alert(error.message);

    }

});


// =====================================
// LOGOUT
// =====================================

function logout() {

    authToken = "";
    currentUser = null;

    localStorage.removeItem("expenseToken");

    document.getElementById("loginForm").reset();
    document.getElementById("passwordForm").reset();

    showLogin();

}


// =====================================
// START APPLICATION AFTER LOGIN
// =====================================

async function startApplication() {

    try {

        const response = await apiFetch("/auth/me");

        const user = await response.json();

        if (!response.ok) {
            logout();
            return;
        }

        currentUser = user;

        if (user.must_change_password) {
            showPasswordPage();
            return;
        }

        showApplication();

        document.getElementById("sidebarUsername").textContent =
            "User: " + user.person;

        document.getElementById("sidebarRole").textContent =
            user.role === "admin" ? "Administrator" : "Regular User";

        const isAdmin = user.role === "admin";

        // Show or hide administrator-only options.

        const adminElements = [
            "editNavButton",
            "deleteNavButton",
            "peopleNavButton",
            "usersNavButton",
            "editActionButton",
            "deleteActionButton",
            "personManagementSection"
        ];

        adminElements.forEach(id => {
            document.getElementById(id).classList.toggle("hidden", !isAdmin);
        });

        // Regular users add expenses only for themselves.

        document.getElementById("adminPersonField")
            .classList.toggle("hidden", !isAdmin);

        document.getElementById("regularPersonName")
            .classList.toggle("hidden", isAdmin);

        document.getElementById("regularPersonName").textContent =
            "Person: " + user.person;

        document.getElementById("person").required = isAdmin;

        await loadPeople();
        await viewExpenses();

    } catch (error) {

        console.error(error);

        alert("Unable to load your account. Please log in again.");

        logout();

    }

}


// =====================================
// ADD EXPENSE
// =====================================

function showAdd() {

    document.getElementById("addSection")
        .classList.remove("hidden");

}

document.getElementById("expenseForm").addEventListener("submit", async function(event) {

    event.preventDefault();

    const expense = {
        person: currentUser.role === "admin"
            ? document.getElementById("person").value
            : null,

        amount: Number(document.getElementById("amount").value),

        category: document.getElementById("category").value,

        date: document.getElementById("date").value
    };

    try {

        const response = await apiFetch("/expenses", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(expense)
        });

        const result = await response.json();

        if (response.ok) {

            alert("Expense added successfully!");

            document.getElementById("expenseForm").reset();

            document.getElementById("addSection")
                .classList.add("hidden");

            await viewExpenses();

        } else {

            alert(result.detail || "Could not add expense.");

        }

    } catch (error) {

        alert(error.message);

    }

});


// =====================================
// DATE FILTER
// =====================================

let fromDateFilter = "";
let toDateFilter = "";

function applyDateFilter() {

    const fromDate = document.getElementById("fromDate").value;
    const toDate = document.getElementById("toDate").value;

    if (!fromDate || !toDate) {
        alert("Please select both From Date and To Date.");
        return;
    }

    if (fromDate > toDate) {
        alert("From Date cannot be later than To Date.");
        return;
    }

    fromDateFilter = fromDate;
    toDateFilter = toDate;

    viewExpenses();

    alert("Date filter applied successfully!");

}

function clearDateFilter() {

    fromDateFilter = "";
    toDateFilter = "";

    document.getElementById("fromDate").value = "";
    document.getElementById("toDate").value = "";

    viewExpenses();

    alert("Date filter cleared!");

}

function filterExpensesByDate(expenses) {

    return expenses.filter(expense => {

        if (fromDateFilter && expense.date < fromDateFilter) {
            return false;
        }

        if (toDateFilter && expense.date > toDateFilter) {
            return false;
        }

        return true;

    });

}


// =====================================
// DISPLAY EXPENSE RECORDS
// =====================================

function escapeHTML(value) {

    return String(value).replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);

}

function displayExpenses(expenses, elementId) {

    let output = "";

    expenses.forEach(expense => {

        output += `
            <div class="expense-row">

                <strong>ID: ${expense.id}</strong>

                <span>${escapeHTML(expense.person)}</span>

                <span>${escapeHTML(expense.category)}</span>

                <span>₹${Number(expense.amount).toFixed(2)}</span>

                <span>${escapeHTML(expense.date)}</span>

            </div>
        `;

    });

    document.getElementById(elementId).innerHTML =
        output || "No expenses found.";

}


// =====================================
// DASHBOARD AND RECENT EXPENSES
// =====================================

async function viewExpenses() {

    try {

        const response = await apiFetch("/expenses");

        const data = await response.json();

        if (!response.ok) {
            alert(data.detail || "Could not load expenses.");
            return;
        }

        const filteredExpenses = filterExpensesByDate(data.expenses);

        document.getElementById("totalRecords").textContent =
            filteredExpenses.length;

        let total = 0;

        filteredExpenses.forEach(expense => {
            total += Number(expense.amount);
        });

        document.getElementById("totalAmount").textContent =
            "₹" + total.toFixed(2);

        const recentExpenses = [...filteredExpenses]
            .sort((a, b) => b.id - a.id)
            .slice(0, 5);

        displayExpenses(recentExpenses, "expenseList");

    } catch (error) {

        console.error(error);

    }

}


// =====================================
// VIEW OPTIONS
// =====================================

function showViewOptions() {

    document.getElementById("viewOptions")
        .classList.remove("hidden");

    document.getElementById("viewResults")
        .classList.add("hidden");

}


// =====================================
// VIEW ALL EXPENSES
// =====================================

async function viewAllExpenses() {

    try {

        const response = await apiFetch("/expenses");

        const data = await response.json();

        if (!response.ok) {
            alert(data.detail || "Could not load expenses.");
            return;
        }

        const filteredExpenses = filterExpensesByDate(data.expenses);

        document.getElementById("viewResultTitle").textContent =
            "All Expenses";

        displayExpenses(
            [...filteredExpenses].sort((a, b) => b.id - a.id),
            "viewResultList"
        );

        document.getElementById("viewResults")
            .classList.remove("hidden");

    } catch (error) {

        alert(error.message);

    }

}


// =====================================
// VIEW PARTICULAR PERSON
// =====================================

function showPersonView() {

    document.getElementById("personViewSection")
        .classList.remove("hidden");

}

async function viewPersonExpenses() {

    const person = document.getElementById("viewPerson").value;

    if (!person) {
        alert("Please select a person.");
        return;
    }

    try {

        const response = await apiFetch("/expenses");

        const data = await response.json();

        if (!response.ok) {
            alert(data.detail || "Could not load expenses.");
            return;
        }

        const filteredExpenses = filterExpensesByDate(data.expenses);

        const personExpenses = filteredExpenses.filter(
            expense => expense.person === person
        );

        document.getElementById("viewResultTitle").textContent =
            "Expenses of " + person;

        displayExpenses(
            [...personExpenses].sort((a, b) => b.id - a.id),
            "viewResultList"
        );

        document.getElementById("viewResults")
            .classList.remove("hidden");

    } catch (error) {

        alert(error.message);

    }

}


// =====================================
// EDIT EXPENSE - ADMIN ONLY
// =====================================

function showEdit() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("editSection")
        .classList.remove("hidden");

    document.getElementById("editForm")
        .classList.add("hidden");

}

async function findExpense() {

    const id = Number(document.getElementById("editId").value);

    if (!id || id < 1) {
        alert("Enter a valid Expense ID.");
        return;
    }

    try {

        const response = await apiFetch("/expenses");

        const data = await response.json();

        const expense = data.expenses.find(item => item.id === id);

        if (!expense) {
            alert("Expense not found.");
            return;
        }

        const dropdown = document.getElementById("editPerson");

        if (![...dropdown.options].some(option => option.value === expense.person)) {

            const option = document.createElement("option");

            option.value = expense.person;
            option.textContent = expense.person + " (Inactive)";

            dropdown.appendChild(option);

        }

        dropdown.value = expense.person;

        document.getElementById("editAmount").value = expense.amount;
        document.getElementById("editCategory").value = expense.category;
        document.getElementById("editDate").value = expense.date;

        document.getElementById("editForm")
            .classList.remove("hidden");

    } catch (error) {

        alert(error.message);

    }

}

document.getElementById("editForm").addEventListener("submit", async function(event) {

    event.preventDefault();

    const id = Number(document.getElementById("editId").value);

    const updatedExpense = {
        person: document.getElementById("editPerson").value,
        amount: Number(document.getElementById("editAmount").value),
        category: document.getElementById("editCategory").value,
        date: document.getElementById("editDate").value
    };

    try {

        const response = await apiFetch(`/expenses/${id}`, {
            method: "PUT",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(updatedExpense)
        });

        const result = await response.json();

        if (response.ok) {

            alert("Expense updated successfully!");

            document.getElementById("editForm").reset();

            document.getElementById("editForm")
                .classList.add("hidden");

            document.getElementById("editId").value = "";

            await viewExpenses();

        } else {

            alert(result.detail || "Could not update expense.");

        }

    } catch (error) {

        alert(error.message);

    }

});


// =====================================
// DELETE EXPENSE - ADMIN ONLY
// =====================================

function showDelete() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("deleteSection")
        .classList.remove("hidden");

    document.getElementById("deleteDetails").innerHTML = "";

}

async function findDeleteExpense() {

    const id = Number(document.getElementById("deleteId").value);

    if (!id || id < 1) {
        alert("Enter a valid Expense ID.");
        return;
    }

    try {

        const response = await apiFetch("/expenses");

        const data = await response.json();

        const expense = data.expenses.find(item => item.id === id);

        if (!expense) {
            alert("Expense not found.");
            return;
        }

        document.getElementById("deleteDetails").innerHTML = `

            <div class="card">

                <h3>Expense Details</h3>

                <p>ID: ${expense.id}</p>

                <p>Person: ${escapeHTML(expense.person)}</p>

                <p>Category: ${escapeHTML(expense.category)}</p>

                <p>Amount: ₹${Number(expense.amount).toFixed(2)}</p>

                <p>Date: ${escapeHTML(expense.date)}</p>

                <button type="button" onclick="confirmDelete(${expense.id})">
                    Confirm Delete
                </button>

            </div>

        `;

    } catch (error) {

        alert(error.message);

    }

}

async function confirmDelete(id) {

    const confirmed = confirm(
        "Are you sure you want to delete this expense?"
    );

    if (!confirmed) {
        return;
    }

    try {

        const response = await apiFetch(`/expenses/${id}`, {
            method: "DELETE"
        });

        const result = await response.json();

        if (response.ok) {

            alert("Expense deleted successfully!");

            document.getElementById("deleteId").value = "";

            document.getElementById("deleteDetails").innerHTML = "";

            await viewExpenses();

        } else {

            alert(result.detail || "Could not delete expense.");

        }

    } catch (error) {

        alert(error.message);

    }

}


// =====================================
// LOAD PEOPLE
// =====================================

async function loadPeople() {

    try {

        const response = await apiFetch("/people");

        const data = await response.json();

        if (!response.ok) {
            alert(data.detail || "Could not load people.");
            return;
        }

        const dropdowns = [
            "person",
            "editPerson",
            "viewPerson",
            "deletePersonSelect",
            "newUserPerson"
        ];

        dropdowns.forEach(id => {

            const dropdown = document.getElementById(id);

            if (!dropdown) {
                return;
            }

            const previousValue = dropdown.value;

            dropdown.innerHTML = "";

            const placeholder = document.createElement("option");

            placeholder.value = "";
            placeholder.textContent = "Select Person";

            dropdown.appendChild(placeholder);

            data.people.forEach(name => {

                const option = document.createElement("option");

                option.value = name;
                option.textContent = name;

                dropdown.appendChild(option);

            });

            if (data.people.includes(previousValue)) {
                dropdown.value = previousValue;
            }

        });

    } catch (error) {

        console.error(error);

    }

}


// =====================================
// PERSON MANAGEMENT - ADMIN ONLY
// =====================================

function showAddPerson() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("addPersonSection")
        .classList.remove("hidden");

}

function showDeletePerson() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("deletePersonSection")
        .classList.remove("hidden");

    loadPeople();

}

async function addPerson() {

    const name = document.getElementById("newPersonName").value.trim();

    if (!name) {
        alert("Enter a person's name.");
        return;
    }

    try {

        const response = await apiFetch("/people", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                name: name
            })
        });

        const result = await response.json();

        if (response.ok) {

            alert("Person added successfully!");

            document.getElementById("newPersonName").value = "";

            document.getElementById("addPersonSection")
                .classList.add("hidden");

            await loadPeople();

        } else {

            alert(result.detail || "Could not add person.");

        }

    } catch (error) {

        alert(error.message);

    }

}

async function deletePerson() {

    const name = document.getElementById("deletePersonSelect").value;

    if (!name) {
        alert("Please select a person.");
        return;
    }

    const confirmed = confirm(
        "Remove " + name +
        " from the active people list? Existing expenses will be preserved."
    );

    if (!confirmed) {
        return;
    }

    try {

        const response = await apiFetch(
            `/people/${encodeURIComponent(name)}`,
            {
                method: "DELETE"
            }
        );

        const result = await response.json();

        if (response.ok) {

            alert("Person removed. Existing expenses are preserved.");

            await loadPeople();

            document.getElementById("deletePersonSection")
                .classList.add("hidden");

            await viewExpenses();

        } else {

            alert(result.detail || "Could not delete person.");

        }

    } catch (error) {

        alert(error.message);

    }

}


// =====================================
// USER MANAGEMENT - ADMIN ONLY
// =====================================

function showUserManagement() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("userManagementSection")
        .classList.remove("hidden");

    loadUsers();

}

document.getElementById("createUserForm").addEventListener("submit", async function(event) {

    event.preventDefault();

    const username = document.getElementById("newUsername").value.trim();

    const person = document.getElementById("newUserPerson").value;

    const temporaryPassword =
        document.getElementById("temporaryPassword").value;

    if (!person) {
        alert("Please select a person.");
        return;
    }

    try {

        const response = await apiFetch("/users", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                username: username,
                person: person,
                temporary_password: temporaryPassword
            })
        });

        const result = await response.json();

        if (response.ok) {

            alert(
                "User account created successfully!\n\n" +
                "Username: " + result.username +
                "\nAsk the user to change their temporary password at first login."
            );

            document.getElementById("createUserForm").reset();

            await loadUsers();

        } else {

            alert(result.detail || "Could not create user account.");

        }

    } catch (error) {

        alert(error.message);

    }

});

async function loadUsers() {

    try {

        const response = await apiFetch("/users");

        const data = await response.json();

        if (!response.ok) {
            alert(data.detail || "Could not load accounts.");
            return;
        }

        let output = "";

        data.users.forEach(user => {

            output += `
                <div class="card">

                    <p><strong>Username:</strong> ${escapeHTML(user.username)}</p>

                    <p><strong>Person:</strong> ${escapeHTML(user.person)}</p>

                    <p><strong>Role:</strong> ${escapeHTML(user.role)}</p>

                    <p><strong>Status:</strong>
                        ${user.active ? "Active" : "Inactive"}
                    </p>

                </div>
            `;

        });

        document.getElementById("userList").innerHTML =
            output || "No accounts found.";

    } catch (error) {

        alert(error.message);

    }

}


// =====================================
// SIDEBAR NAVIGATION
// =====================================

function goDashboard() {

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });

}

function openSidebarSection(sectionId, openFunction) {

    openFunction();

    document.getElementById(sectionId).scrollIntoView({
        behavior: "smooth",
        block: "start"
    });

}

function goPersonManagement() {

    if (currentUser.role !== "admin") {
        alert("Administrator permission required.");
        return;
    }

    document.getElementById("personManagementSection")
        .scrollIntoView({
            behavior: "smooth",
            block: "start"
        });

}


// =====================================
// CHECK EXISTING LOGIN WHEN PAGE OPENS
// =====================================

async function checkExistingLogin() {

    if (!authToken) {

        showLogin();

        return;

    }

    try {

        const response = await apiFetch("/auth/me");

        if (!response.ok) {

            logout();

            return;

        }

        const user = await response.json();

        currentUser = user;

        if (user.must_change_password) {

            showPasswordPage();

            return;

        }

        await startApplication();

    } catch (error) {

        console.error(error);

        logout();

    }

}

checkExistingLogin();
