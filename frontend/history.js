const API_BASE = "/api";

const historyBody = document.querySelector("#historyTable tbody");

async function loadRuns() {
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
        console.error(err);
        historyBody.innerHTML = `<tr><td colspan="5">Не удалось загрузить историю. Сервис недоступен.</td></tr>`;
    }
}

loadRuns();
