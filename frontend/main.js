const API_BASE = "/api";
const CUSTOM_SCENARIO_ID = 7;

const SCENARIO_NAMES = {
    0: "Базовый",
    1: "Сдвиг вверх, %",
    2: "Сдвиг вниз, %",
    3: "Увеличение наклона, %",
    4: "Уменьшение наклона, %",
    5: "Рост коротких, %",
    6: "Снижение коротких, %",
    [CUSTOM_SCENARIO_ID]: "Пользовательский сценарий"
};

const dateInput = document.getElementById("dateInput");
const loadBtn = document.getElementById("loadBtn");
const messageEl = document.getElementById("message");
const resultsBody = document.querySelector("#resultsTable tbody");
const downloadCsvBtn = document.getElementById("downloadCsv");
const downloadExcelBtn = document.getElementById("downloadExcel");
const scenariosFilter = document.getElementById("scenariosFilter");
const customScenarioOption = document.getElementById("customScenarioOption");
const customScenarioFilter = document.getElementById("customScenarioFilter");

const modal = document.getElementById('scenarioModal');
const openBtn = document.getElementById('openScenarioFormBtn');
const closeBtn = document.getElementById('closeModalBtn');
const submitBtn = document.getElementById('submitScenarioBtn');
const inputsContainer = document.getElementById('scenarioInputs');

const historyModal = document.getElementById('historyModal');
const openHistoryBtn = document.getElementById('openHistoryBtn');
const closeHistoryBtn = document.getElementById('closeHistoryBtn');
const historyBody = document.querySelector("#historyTable tbody");

const FORM_TENORS = [
    '1d', '1m', '3m', '6m', '9m', '1y', '1.5y', '2y', '3y', '4y', 
    '5y', '6y', '7y', '8y', '9y', '10y', '15y', '20y', '30y'
];

let allRows = [];
let customRows = [];
let curvesRequestId = 0;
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
            <td>${row.rate_pct.toFixed(4)}</td>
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
    if (chartInstance) {
        chartInstance.destroy();
        chartInstance = null;
    }
    if (rows.length === 0) return;

    const labels = [];
    const seen = new Set();
    rows.forEach(r => {
        if (!seen.has(r.tenor_label)) {
            seen.add(r.tenor_label);
            labels.push(r.tenor_label);
        }
    });

    const scenarios = new Map();
    for (const row of rows) {
        const id = row.scenario_id;
        const isCustom = id === CUSTOM_SCENARIO_ID;
        if (!scenarios.has(id)) {
            scenarios.set(id, {
                label: isCustom ? SCENARIO_NAMES[id] : `${row.scenario_code} (${SCENARIO_NAMES[id]})`,
                data: [],
                borderColor: isCustom ? "red" : id === 0 ? "blue" : `hsl(${id * 50}, 70%, 50%)`,
                borderDash: isCustom ? [5, 5] : [],
                fill: false,
            });
        }
        scenarios.get(id).data.push(row.rate_pct);
    }

    chartInstance = new Chart(ctx, {
        type: "line",
        data: { labels, datasets: Array.from(scenarios.values()) },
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
    const filteredRows = getSelectedScenarios().flatMap(id =>
        id === CUSTOM_SCENARIO_ID ? customRows : allRows.filter(row => row.scenario_id === id)
    );
    renderTable(filteredRows);
    renderChart(filteredRows);
}

function clearCurves() {
    allRows = [];
    customRows = [];
    customScenarioFilter.checked = false;
    customScenarioOption.hidden = true;
    openBtn.disabled = true;
    modal.style.display = "none";
    scenariosFilter.style.display = "none";
    applyFilter();
}

dateInput.addEventListener('change', () => {
    curvesRequestId++;
    clearCurves();
    clearMessage();
});

async function loadCurves() {
    const requestId = ++curvesRequestId;
    const date = dateInput.value;
    clearMessage();
    clearCurves();

    if (!date) {
        showMessage("Пожалуйста, выберите дату.", "error");
        return;
    }

    showMessage("Загрузка данных...", "info");

    try {
        const response = await fetch(`${API_BASE}/curves?date=${date}`);

        if (requestId !== curvesRequestId) return;

        if (response.status === 404) {
            showMessage(`Кривые за ${date} не найдены.`, "error");
            return;
        }

        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);

        const data = await response.json();
        if (requestId !== curvesRequestId) return;

        allRows = data;
        openBtn.disabled = false;
        scenariosFilter.style.display = "flex";
        applyFilter();
        showMessage(`Загружено ${data.length} строк за ${date}.`, "info");
    } catch (err) {
        if (requestId !== curvesRequestId) return;
        console.error(err);
        showMessage("Сервис недоступен. Проверьте бэкенд.", "error");
        openBtn.disabled = true;
    }
}

downloadCsvBtn.addEventListener("click", () => {
    const selectedIds = getSelectedScenarios();
    if (selectedIds.length === 0) {
        showMessage("Ничего не выбрано.", "error");
        return;
    }
    
    const visibleRows = Array.from(resultsBody.querySelectorAll("tr")).map(tr => 
        Array.from(tr.querySelectorAll("td")).map(td => td.innerText.replace(/\n/g, ' '))
    );

    if (visibleRows.length === 0) return;

    const headers = ["Сценарий", "Тенор", "Срок (лет)", "Ставка, %", "DF", "Метод получения базовой ставки", "Интерп.", "Экстрап.", "Время расчёта", "Тип запуска"];
    const csv = [headers, ...visibleRows].map(e => e.join(";")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `curves_${dateInput.value}.csv`;
    link.click();
});

downloadExcelBtn.addEventListener("click", () => {
    const selectedIds = getSelectedScenarios();
    if (selectedIds.length === 0) {
        showMessage("Ничего не выбрано.", "error");
        return;
    }

    const headers = ["Сценарий", "Тенор", "Срок (лет)", "Ставка, %", "DF", "Метод получения базовой ставки", "Интерп.", "Экстрап.", "Время расчёта", "Тип запуска"];
    const visibleRows = Array.from(resultsBody.querySelectorAll("tr")).map(tr => {
        const rowObj = {};
        const tds = tr.querySelectorAll("td");
        headers.forEach((h, i) => {
            rowObj[h] = tds[i] ? tds[i].innerText.replace(/\n/g, ' ') : "";
        });
        return rowObj;
    });

    if (visibleRows.length === 0) return;

    const worksheet = XLSX.utils.json_to_sheet(visibleRows);
    const numericColumns = [[2, "0.####"], [3, "0.0000"], [4, "0.000000"]];
    for (let row = 1; row <= visibleRows.length; row++) {
        for (const [col, format] of numericColumns) {
            const cell = worksheet[XLSX.utils.encode_cell({r: row, c: col})];
            cell.t = "n";
            cell.v = Number(cell.v);
            cell.z = format;
        }
    }
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Curves");
    XLSX.writeFile(workbook, `curves_${dateInput.value}.xlsx`);
});

loadBtn.addEventListener("click", loadCurves);
scenariosFilter.addEventListener("change", applyFilter);

openBtn.addEventListener('click', () => {
    inputsContainer.innerHTML = '';
    FORM_TENORS.forEach(tenor => {
        const div = document.createElement('div');
        div.className = 'input-group';
        div.innerHTML = `
            <label>${tenor} (п.п.)</label>
            <input type="text" id="shift_${tenor}" placeholder="+2 или -0.5">
        `;
        inputsContainer.appendChild(div);
    });
    modal.style.display = "block";
});

closeBtn.addEventListener('click', () => modal.style.display = "none");
window.addEventListener('click', (event) => {
    if (event.target === modal) modal.style.display = "none";
});

openHistoryBtn.addEventListener('click', async () => {
    historyBody.innerHTML = "<tr><td colspan='5'>Загрузка...</td></tr>";
    historyModal.style.display = "block";
    try {
        const response = await fetch(`${API_BASE}/runs`);
        if (!response.ok) throw new Error();
        const data = await response.json();
        historyBody.innerHTML = "";
        data.forEach(row => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td>${row.report_date}</td>
                <td>${row.run_type}</td>
                <td>${row.status}</td>
                <td>${new Date(row.started_at).toLocaleString('ru-RU')}</td>
                <td>${row.error_message || "—"}</td>
            `;
            historyBody.appendChild(tr);
        });
    } catch (err) {
        historyBody.innerHTML = "<tr><td colspan='5'>Ошибка загрузки истории</td></tr>";
    }
});

closeHistoryBtn.addEventListener('click', () => historyModal.style.display = "none");
window.addEventListener('click', (event) => {
    if (event.target === historyModal) historyModal.style.display = "none";
});

submitBtn.addEventListener('click', async () => {
    const reportDate = dateInput.value;
    const requestId = curvesRequestId;
    const shiftsArray = [];
    let hasValue = false;
    let errorTenor = null;

    FORM_TENORS.forEach(tenor => {
        const input = document.getElementById(`shift_${tenor}`);
        let val = input.value.trim();

        if (val !== '') {
            val = val.replace(',', '.');
            const num = Number(val);
            
            if (isNaN(num) || !/^[+-]?\d+(\.\d+)?$/.test(val)) {
                errorTenor = tenor;
                return;
            }
            
            if (num !== 0) {
                hasValue = true;
                shiftsArray.push({ tenor_label: tenor, shift_pp: num });
            }
        }
    });

    if (errorTenor) {
        alert(`Некорректное значение для бакета ${errorTenor}. Введите число (например, 2, +2 или -0.5).`);
        return;
    }

    if (!hasValue) {
        alert("Вы оставили все поля пустыми или ввели только нули. Укажите хотя бы один ненулевой сдвиг.");
        return;
    }

    const payload = { report_date: reportDate, shifts: shiftsArray };
    submitBtn.disabled = true;
    const originalText = submitBtn.textContent;
    submitBtn.textContent = "Расчёт...";

    try {
        const response = await fetch(`${API_BASE}/v1/curves/custom-scenario`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.detail || "Ошибка сервера");
        }

        const customData = await response.json();
        if (requestId !== curvesRequestId) return;

        if (customData.points.some(point => !Number.isFinite(point.discount_factor))) {
            throw new Error("Сервис не вернул DF для всех сроков пользовательской кривой");
        }

        const baseByTenor = new Map(allRows
            .filter(row => row.scenario_id === 0)
            .map(row => [row.tenor_label.toLowerCase(), row]));
        customRows = customData.points.map(point => ({
            ...baseByTenor.get(point.tenor_label.toLowerCase()),
            ...point,
            scenario_id: CUSTOM_SCENARIO_ID,
            scenario_code: "custom",
        }));
        customScenarioOption.hidden = false;
        customScenarioFilter.checked = true;
        modal.style.display = "none";
        applyFilter();

    } catch (err) {
        if (requestId === curvesRequestId) alert(`Ошибка при расчёте: ${err.message}`);
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
    }
});
