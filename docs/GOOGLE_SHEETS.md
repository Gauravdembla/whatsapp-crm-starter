# Calling the CRM API from Google Sheets (Apps Script)

All endpoints accept an API key in the `x-api-key` header. Create one in the dashboard under **Automation → API keys** with scopes `campaigns:write` and `connections:write` (or `all`). Base URL is your API domain, e.g. `https://api.crm.example.com`.

## Endpoints used from Sheets

| Action | Request |
|---|---|
| Trigger a scheduled campaign now | `POST /v1/campaigns/by-name/{campaignName}/trigger-now` (or `/v1/campaigns/{id}/trigger-now`) |
| Cancel a scheduled or running campaign | `POST /v1/campaigns/by-name/{campaignName}/cancel` |
| Read campaign status + stats | `GET /v1/campaigns/by-name/{campaignName}` |
| Create a campaign from a batch | `POST /v1/campaigns` with `{ "name", "batchLabel", "connectionName", "templateName", "bodyParams": [...], "scheduleType": "scheduled", "scheduledAt": "2026-09-25T13:30:00Z" }` |
| Update a WATeam / Meta connection | `PATCH /v1/connections/{id}` with any of `name, accessToken, crmApiKey, apiBaseUrl, ratePerSec, sendConcurrency, dailyLimit, status` |
| Delete a connection | `DELETE /v1/connections/{id}` |
| List connections (to find ids) | `GET /v1/connections` |

Errors come back as `application/problem+json` with `status`, `title`, `detail`.

## Apps Script

```javascript
const BASE_URL = 'https://api.crm.example.com';
const API_KEY = PropertiesService.getScriptProperties().getProperty('AOE_API_KEY'); // store the key in Script Properties, never in a cell

function callCrm(method, path, body) {
  const res = UrlFetchApp.fetch(BASE_URL + path, {
    method, contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': API_KEY },
    payload: body ? JSON.stringify(body) : undefined,
  });
  const json = res.getContentText() ? JSON.parse(res.getContentText()) : {};
  if (res.getResponseCode() >= 400) throw new Error(`${res.getResponseCode()} ${json.title || ''}: ${json.detail || ''}`);
  return json;
}

// Column A = campaign name. Run from a custom menu or a button.
function triggerSelectedCampaign() {
  const name = SpreadsheetApp.getActiveSheet().getActiveCell().getValue();
  const c = callCrm('post', `/v1/campaigns/by-name/${encodeURIComponent(name)}/trigger-now`);
  SpreadsheetApp.getUi().alert(`Triggered ${c.name} — status ${c.status}`);
}

function cancelSelectedCampaign() {
  const name = SpreadsheetApp.getActiveSheet().getActiveCell().getValue();
  const c = callCrm('post', `/v1/campaigns/by-name/${encodeURIComponent(name)}/cancel`);
  SpreadsheetApp.getUi().alert(`Cancelled ${c.name}`);
}

// Fill column B with live status for every campaign name in column A.
function refreshStatuses() {
  const sheet = SpreadsheetApp.getActiveSheet();
  const names = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  const out = names.map(([name]) => {
    if (!name) return [''];
    try { const c = callCrm('get', `/v1/campaigns/by-name/${encodeURIComponent(name)}`); return [`${c.status} · sent ${c.stats.sent + c.stats.delivered + c.stats.read} · failed ${c.stats.failed}`]; }
    catch (e) { return [String(e.message)]; }
  });
  sheet.getRange(2, 2, out.length, 1).setValues(out);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('AOE CRM')
    .addItem('Trigger campaign (selected cell)', 'triggerSelectedCampaign')
    .addItem('Cancel campaign (selected cell)', 'cancelSelectedCampaign')
    .addItem('Refresh statuses', 'refreshStatuses')
    .addToUi();
}
```
