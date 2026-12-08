const API_BASE = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
    ? "http://localhost:8000"
    : `http://${window.location.hostname}:8000`;

const SCENARIO_NAMES = {
    0: "Базовый", 1: "Сдвиг вверх, %", 2: "Сдвиг вниз, %",
    3: "Увеличение наклона, %", 4: "Уменьшение наклона, %",
    5: "Рост коротких, %", 6: "Снижение коротких, %"
};

const dateInput = document.getElementById("dateInput");
const loadBtn = document.getElementById("loadBtn");
const messageEl = document.getElementById("message");
const resultsBody = document.querySelector("#resultsTable tbody");
const downloadCsvBtn = document.getElementById("downloadCsv");
const downloadExcelBtn = document.getElementById("downloadExcel");
const scenariosFilter = document.getElementById("scenariosFilter");

let allRows = [];
let chartInstance = null;

function showMessage(text, type = "info") {
    messageEl.textContent = text;
    messageEl.className = "message " + type;
}

function clearMessage() {
    messageEl.className = "message";
    messageEl.textContent = "";
}

function getSelectedScenarios() {
    const checkboxes = scenariosFilter.querySelectorAll('input[type="checkbox"]:checked');
    return Array.from(checkboxes).map(cb => parseInt(cb.value));
}

function renderTable(rows) {
    resultsBody.innerHTML = "";
    if (rows.length === 0) return;

    rows.forEach(row => {
        const tr = document.createElement("tr");
        const scenName = SCENARIO_NAMES[row.scenario_id] || row.scenario_code;
        tr.innerHTML = `
            <td><strong>${row.scenario_code}</strong><br><small>${scenName}</small></td>
            <td>${row.tenor_label}</td>
            <td>${row.tenor_years}</td>
            <td>${row.rate_pct}</td>
            <td>${row.discount_factor}</td>
            <td>${row.method}</td>
            <td>${row.is_interpolated ? "true" : "false"}</td>
            <td>${row.is_extrapolated ? "true" : "false"}</td>
            <td>${row.calculated_at}</td>
            <td>${row.run_type}</td>
        `;
        resultsBody.appendChild(tr);
    });
}

function renderChart(rows) {
    const ctx = document.getElementById("curveChart").getContext("2d");
    if (chartInstance) chartInstance.destroy();
    if (rows.length === 0) return;

    const labels = [];
    const seen = new Set();
    rows.forEach(r => {
        if (!seen.has(r.tenor_label)) {
            seen.add(r.tenor_label);
            labels.push(r.tenor_label);
        }
    });

    const scenarios = {};
    rows.forEach(r => {
        if (!scenarios[r.scenario_id]) {
            scenarios[r.scenario_id] = {
                label: `${r.scenario_code} (${SCENARIO_NAMES[r.scenario_id]})`,
                data: [],
                borderColor: r.scenario_id === 0 ? "blue" : `hsl(${r.scenario_id * 50}, 70%, 50%)`,
                fill: false,
            };
        }
        scenarios[r.scenario_id].data.push(r.rate_pct);
    });

    chartInstance = new Chart(ctx, {
        type: "line",
        data: { labels, datasets: Object.values(scenarios) },
        options: {
            responsive: false,
            plugins: { legend: { position: "top" } },
            scales: {
                y: { title: { display: true, text: "Ставка, %" } },
                x: { title: { display: true, text: "Тенор" } },
            },
        },
    });
}

function applyFilter() {
    const selectedIds = getSelectedScenarios();
    const filteredRows = allRows.filter(r => selectedIds.includes(r.scenario_id));
    
    renderTable(filteredRows);
    renderChart(filteredRows);
}

async function loadCurves() {
    clearMessage();
    const date = dateInput.value;
    if (!date) {
        showMessage("Пожалуйста, выберите дату.", "error");
        return;
    }

    showMessage("Загрузка данных...", "info");

    try {
        const response = await fetch(`${API_BASE}/curves?date=${date}`);

        if (response.status === 404) {
            showMessage(`Кривые за ${date} не найдены.`, "error");
            allRows = [];
            renderTable([]);
            renderChart([]);
            scenariosFilter.style.display = "none";
            return;
        }

        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);

        const data = await response.json();
        allRows = data;

        scenariosFilter.style.display = "flex";
        applyFilter();
        
        showMessage(`Загружено ${data.length} строк за ${date}.`, "info");
    } catch (err) {
        console.error(err);
        showMessage("Сервис недоступен. Проверьте бэкенд.", "error");
    }
}

downloadCsvBtn.addEventListener("click", () => {
    const selectedIds = getSelectedScenarios();
    if (selectedIds.length === 0) {
        showMessage("Ничего не выбрано. Отметьте хотя бы один сценарий для выгрузки.", "error");
        return;
    }

    const filteredRows = allRows.filter(r => selectedIds.includes(r.scenario_id));
    if (filteredRows.length === 0) return;

    const headers = Object.keys(filteredRows[0]);
    const rows = filteredRows.map(r => headers.map(h => {
        let val = r[h];
        if (typeof val === 'boolean') return val ? 'true' : 'false';
        return val;
    }));
    
    const csv = [headers, ...rows].map(e => e.join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `curves_${dateInput.value}.csv`;
    link.click();
});

downloadExcelBtn.addEventListener("click", () => {
    const selectedIds = getSelectedScenarios();
    if (selectedIds.length === 0) {
        showMessage("Ничего не выбрано. Отметьте хотя бы один сценарий для выгрузки.", "error");
        return;
    }

    const filteredRows = allRows.filter(r => selectedIds.includes(r.scenario_id));
    if (filteredRows.length === 0) return;

    const exportData = filteredRows.map(r => {
        const newRow = { ...r };
        newRow.is_interpolated = r.is_interpolated ? 'true' : 'false';
        newRow.is_extrapolated = r.is_extrapolated ? 'true' : 'false';
        return newRow;
    });
    
    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Curves");
    XLSX.writeFile(workbook, `curves_${dateInput.value}.xlsx`);
});

loadBtn.addEventListener("click", loadCurves);

scenariosFilter.addEventListener("change", applyFilter);
