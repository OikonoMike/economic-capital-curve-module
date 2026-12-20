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

const METHOD_MAP = {
    "Ближайшее значение": "nearest",
    "Значение MOEX": "moex",
    "Интерполяция": "interpolation",
    "Экстраполяция": "extrapolation",
    "nearest": "nearest",
    "moex": "moex",
    "interpolation": "interpolation",
    "extrapolation": "extrapolation"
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
const scenarioNameInput = document.getElementById('scenarioName');
const templateSelect = document.getElementById('templateSelect');
const addTenorBtn = document.getElementById('addTenorBtn');
const saveTemplateBtn = document.getElementById('saveTemplateBtn');

const historyModal = document.getElementById('historyModal');
const openHistoryBtn = document.getElementById('openHistoryBtn');
const closeHistoryBtn = document.getElementById('closeHistoryBtn');
const historyBody = document.querySelector("#historyTable tbody");

const FORM_TENORS = [
    '1d', '1m', '3m', '6m', '9m', '1y', '1.5y', '2y', '3y', '4y',
    '5y', '6y', '7y', '8y', '9y', '10y', '15y', '20y', '30y'
];

let allRows = [];
let originalAllRows = [];
let customRows = [];
let curvesRequestId = 0;
let chartInstance = null;
let currentScenarioName = "";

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

function scenarioDisplayName(id, code) {
    if (id === CUSTOM_SCENARIO_ID && currentScenarioName) return currentScenarioName;
    return SCENARIO_NAMES[id] || code;
}

function loadTemplates() {
    const raw = localStorage.getItem('irrbb_scenario_templates');
    return raw ? JSON.parse(raw) : [];
}

function saveTemplates(templates) {
    localStorage.setItem('irrbb_scenario_templates', JSON.stringify(templates));
}

function populateTemplateSelect() {
    const templates = loadTemplates();
    templateSelect.innerHTML = '<option value="">— Новый сценарий —</option>';
    templates.forEach((tpl, idx) => {
        const opt = document.createElement('option');
        opt.value = idx;
        opt.textContent = tpl.name;
        templateSelect.appendChild(opt);
    });
}

function addCustomTenorRow(months = "", unit = "m", shift = "") {
    const row = document.createElement('div');
    row.className = 'input-group custom-tenor-row';
    row.style.border = '1px dashed #ced4da';
    row.style.padding = '8px';
    row.style.borderRadius = '6px';
    row.innerHTML = `
        <div style="display:flex; gap:5px; align-items:center; flex-wrap:wrap;">
            <input type="text" class="custom-tenor-value" placeholder="1.5" value="${months}" style="width:70px;" inputmode="decimal">
            <select class="custom-tenor-unit" style="padding:4px;">
                <option value="m" ${unit === 'm' ? 'selected' : ''}>m</option>
                <option value="y" ${unit === 'y' ? 'selected' : ''}>y</option>
            </select>
            <input type="text" class="custom-shift" placeholder="сдвиг" value="${shift}" style="width:70px;" inputmode="decimal">
            <button type="button" class="secondary remove-tenor" style="padding:4px 8px; min-height:32px;">×</button>
        </div>
    `;
    inputsContainer.appendChild(row);
    row.querySelector('.remove-tenor').addEventListener('click', () => row.remove());
}

function applyTemplateByName(index) {
    if (index === "") return;
    const templates = loadTemplates();
    const tpl = templates[Number(index)];
    if (!tpl) return;

    scenarioNameInput.value = tpl.name;
    FORM_TENORS.forEach(t => {
        const input = document.getElementById(`shift_${t}`);
        if (input) input.value = tpl.shifts[t] || "";
    });
    inputsContainer.querySelectorAll('.custom-tenor-row').forEach(el => el.remove());
    (tpl.customTenors || []).forEach(ct => {
        const months = Number(ct.tenor_months);
        if (months % 12 === 0 && months >= 12) {
            addCustomTenorRow(months / 12, 'y', ct.shift_pp);
        } else {
            addCustomTenorRow(months, 'm', ct.shift_pp);
        }
    });
}

function renderTable(rows) {
    resultsBody.innerHTML = "";
    if (rows.length === 0) return;

        const sorted = [...rows].sort((a, b) => {
        if (a.scenario_id !== b.scenario_id) return a.scenario_id - b.scenario_id;
        return a.tenor_years - b.tenor_years;
    });

    sorted.forEach(row => {
        const tr = document.createElement("tr");
        const scenName = scenarioDisplayName(row.scenario_id, row.scenario_code);
        const rate = typeof row.rate_pct === 'number' ? row.rate_pct.toFixed(4) : row.rate_pct;
        tr.innerHTML = `
            <td><strong>${row.scenario_code}</strong><br><small>${scenName}</small></td>
            <td>${row.tenor_label}</td>
            <td>${typeof row.tenor_years === 'number' ? row.tenor_years.toFixed(4) : row.tenor_years}</td>
            <td>${rate}</td>
            <td>${row.discount_factor}</td>
            <td>${row.method || "—"}</td>
            <td>${row.is_interpolated ? "true" : "false"}</td>
            <td>${row.is_extrapolated ? "true" : "false"}</td>
            <td>${row.calculated_at || "—"}</td>
            <td>${row.run_type || "custom"}</td>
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

    const pointMap = new Map();
    rows.forEach(r => {
        const key = r.tenor_years;
        if (!pointMap.has(key)) {
            pointMap.set(key, r.tenor_label);
        }
    });

    const sortedKeys = Array.from(pointMap.keys()).sort((a, b) => a - b);
    const labels = sortedKeys.map(years => pointMap.get(years));

    const scenarios = new Map();
    for (const row of rows) {
        const id = row.scenario_id;
        const isCustom = id === CUSTOM_SCENARIO_ID;
        if (!scenarios.has(id)) {
            scenarios.set(id, {
                label: isCustom ? scenarioDisplayName(id, row.scenario_code) : `${row.scenario_code} (${SCENARIO_NAMES[id]})`,
                data: new Array(sortedKeys.length).fill(null),
                borderColor: isCustom ? "red" : id === 0 ? "blue" : `hsl(${id * 50}, 70%, 50%)`,
                borderDash: isCustom ? [5, 5] : [],
                fill: false,
                spanGaps: true,
            });
        }
        const idx = sortedKeys.indexOf(row.tenor_years);
        scenarios.get(id).data[idx] = row.rate_pct;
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
    currentScenarioName = "";
    if (customScenarioFilter) customScenarioFilter.checked = false;
    if (customScenarioOption) customScenarioOption.hidden = true;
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
        originalAllRows = data.map(row => ({ ...row }));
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
            const cellRef = XLSX.utils.encode_cell({r: row, c: col});
            const cell = worksheet[cellRef];
            if (cell) {
                const num = Number(String(cell.v).replace(',', '.'));
                if (!isNaN(num)) {
                    cell.t = "n";
                    cell.v = num;
                    cell.z = format;
                }
            }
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
    scenarioNameInput.value = "";
    populateTemplateSelect();
    modal.style.display = "block";
});

closeBtn.addEventListener('click', () => modal.style.display = "none");
window.addEventListener('click', (event) => {
    if (event.target === modal) modal.style.display = "none";
});

addTenorBtn.addEventListener('click', () => addCustomTenorRow());

saveTemplateBtn.addEventListener('click', () => {
    const name = scenarioNameInput.value.trim();
    if (!name) { alert("Введите название сценария."); return; }

    const shifts = {};
    FORM_TENORS.forEach(t => {
        const input = document.getElementById(`shift_${t}`);
        if (input && input.value.trim() !== "") shifts[t] = input.value.trim();
    });

    const custom = [];
    inputsContainer.querySelectorAll('.custom-tenor-row').forEach(row => {
        const val = row.querySelector('.custom-tenor-value').value.trim();
        const unit = row.querySelector('.custom-tenor-unit').value;
        const shift = row.querySelector('.custom-shift').value.trim();
        if (val !== "") {
            let months = parseFloat(val.replace(',', '.'));
            if (unit === 'y') months *= 12;
            custom.push({ tenor_months: Math.round(months * 10000) / 10000, shift_pp: shift.replace(',', '.') });
        }
    });

    const templates = loadTemplates();
    const idx = templates.findIndex(t => t.name === name);
    const newTpl = { name, shifts, customTenors: custom };
    if (idx >= 0) templates[idx] = newTpl; else templates.push(newTpl);
    saveTemplates(templates);
    populateTemplateSelect();

    const newIdx = templates.findIndex(t => t.name === name);
    if (newIdx >= 0) templateSelect.value = String(newIdx);

    alert("Шаблон сохранён!");
});

templateSelect.addEventListener('change', (e) => applyTemplateByName(e.target.value));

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
    const scenarioName = scenarioNameInput.value.trim() || "Пользовательский сценарий";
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

    inputsContainer.querySelectorAll('.custom-tenor-row').forEach(row => {
        const val = row.querySelector('.custom-tenor-value').value.trim().replace(',', '.');
        const unit = row.querySelector('.custom-tenor-unit').value;
        let shiftVal = row.querySelector('.custom-shift').value.trim().replace(',', '.');

        if (val !== '') {
            const num = Number(val);
            if (isNaN(num) || !/^[+-]?\d+(\.\d+)?$/.test(val)) {
                errorTenor = "новый срок";
                return;
            }
            const shiftNum = shiftVal === '' ? 0 : Number(shiftVal);
            if (isNaN(shiftNum)) {
                errorTenor = "сдвиг нового срока";
                return;
            }
            if (shiftNum !== 0) {
                hasValue = true;
                if (unit === 'm') {
                    shiftsArray.push({ tenor_months: Math.round(num * 10000) / 10000, shift_pp: shiftNum });
                } else {
                    shiftsArray.push({ tenor_months: Math.round(num * 12 * 10000) / 10000, shift_pp: shiftNum });
                }
            }
        }
    });

    if (errorTenor) {
        alert(`Некорректное значение для ${errorTenor}.`);
        return;
    }
    if (!hasValue) {
        alert("Укажите хотя бы один ненулевой сдвиг.");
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

        currentScenarioName = scenarioName;

        allRows = originalAllRows.map(row => ({ ...row }));

        const existingBaseLabels = new Set(
            allRows
                .filter(row => row.scenario_id === 0)
                .map(row => row.tenor_label.toLowerCase())
        );

        for (const point of customData.points) {
            const label = point.tenor_label;
            if (!existingBaseLabels.has(label.toLowerCase())) {
                allRows.push({
                    scenario_id: 0,
                    scenario_code: "base",
                    tenor_label: label,
                    tenor_years: point.tenor_years,
                    rate_pct: point.base_rate_pct,
                    discount_factor: point.base_discount_factor,
                    method: METHOD_MAP[point.method] || point.method || (point.is_extrapolated ? "extrapolation" : point.is_interpolated ? "interpolation" : "nearest"),
                    is_interpolated: point.is_interpolated ?? false,
                    is_extrapolated: point.is_extrapolated ?? false,
                    calculated_at: point.calculated_at || "—",
                    run_type: "custom",
                });
                existingBaseLabels.add(label.toLowerCase());
            }
        }

        const baseByTenor = new Map(
            allRows
                .filter(row => row.scenario_id === 0)
                .map(row => [row.tenor_label.toLowerCase(), row])
        );

                customRows = customData.points.map(point => {
            const base = baseByTenor.get(point.tenor_label.toLowerCase()) || {};
            return {
                ...base,
                ...point,
                method: METHOD_MAP[point.method] || point.method || base.method || "—",
                calculated_at: point.calculated_at || base.calculated_at || "—",
                scenario_id: CUSTOM_SCENARIO_ID,
                scenario_code: "custom",
            };
        });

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
