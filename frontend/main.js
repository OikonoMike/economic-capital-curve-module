const API_BASE = "/api";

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

const modal = document.getElementById('scenarioModal');
const openBtn = document.getElementById('openScenarioFormBtn');
const closeBtn = document.getElementById('closeModalBtn');
const submitBtn = document.getElementById('submitScenarioBtn');
const inputsContainer = document.getElementById('scenarioInputs');

const FORM_TENORS = [
    '1d', '1m', '3m', '6m', '9m', '1y', '1.5y', '2y', '3y', '4y', 
    '5y', '6y', '7y', '8y', '9y', '10y', '15y', '20y', '30y'
];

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

function renderChartWithCustom(standardRows, customPoints) {
    const ctx = document.getElementById("curveChart").getContext("2d");
    if (chartInstance) chartInstance.destroy();
    
    const basePoints = standardRows.filter(r => r.scenario_id === 0);
    const labels = basePoints.map(r => r.tenor_label);
    const baseData = basePoints.map(r => r.rate_pct);
    const customData = customPoints.map(p => p.rate_pct);

    chartInstance = new Chart(ctx, {
        type: "line",
        data: {
            labels: labels,
            datasets: [
                {
                    label: "Базовая кривая",
                    data: baseData,
                    borderColor: "blue",
                    fill: false,
                },
                {
                    label: "Пользовательский сценарий",
                    data: customData,
                    borderColor: "red",
                    borderDash: [5, 5],
                    fill: false,
                }
            ]
        },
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

dateInput.addEventListener('change', () => {
    allRows = [];
    if (chartInstance) chartInstance.destroy();
    document.getElementById('openScenarioFormBtn').disabled = true;
    scenariosFilter.style.display = "none";
    renderTable([]);
    clearMessage();
});

async function loadCurves() {
    clearMessage();
    const date = dateInput.value;
    
    document.getElementById('openScenarioFormBtn').disabled = true;
    if (chartInstance) chartInstance.destroy();

    if (!date) {
        showMessage("Пожалуйста, выберите дату.", "error");
        return;
    }

    showMessage("Загрузка данных...", "info");

    try {
        const response = await fetch(`${API_BASE}/curves?date=${date}`);

        if (dateInput.value !== date) {
            console.warn("Дата изменилась во время загрузки. Игнорируем ответ за " + date);
            return; 
        }

        if (response.status === 404) {
            showMessage(`Кривые за ${date} не найдены.`, "error");
            allRows = [];
            renderTable([]);
            renderChart([]);
            scenariosFilter.style.display = "none";
            document.getElementById('openScenarioFormBtn').disabled = true;
            return;
        }

        if (!response.ok) throw new Error(`Ошибка сервера: ${response.status}`);

        const data = await response.json();
        
        if (dateInput.value !== date) {
            return;
        }

        allRows = data;
        document.getElementById('openScenarioFormBtn').disabled = false;
        scenariosFilter.style.display = "flex";
        applyFilter();
        
        showMessage(`Загружено ${data.length} строк за ${date}.`, "info");
    } catch (err) {
        if (dateInput.value !== date) {
            return;
        }
        
        console.error(err);
        showMessage("Сервис недоступен. Проверьте бэкенд.", "error");
        document.getElementById('openScenarioFormBtn').disabled = true;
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

closeBtn.addEventListener('click', () => {
    modal.style.display = "none";
});

window.addEventListener('click', (event) => {
    if (event.target === modal) {
        modal.style.display = "none";
    }
});

submitBtn.addEventListener('click', async () => {
    const reportDate = dateInput.value;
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
                shiftsArray.push({
                    tenor_label: tenor,
                    shift_pp: num
                });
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

    const payload = {
        report_date: reportDate,
        shifts: shiftsArray
    };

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
        
        if (dateInput.value !== reportDate) {
            console.warn("Дата изменилась во время запроса. Игнорируем старый результат.");
            return;
        }

        modal.style.display = "none";
        renderChartWithCustom(allRows, customData.points);

    } catch (err) {
        alert(`Ошибка при расчёте: ${err.message}`);
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
    }
});
