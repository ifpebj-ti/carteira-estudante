import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const BASE_URL = (__ENV.BASE_URL || "http://localhost:8000").replace(/\/+$/, "");
const STUDENT_LOGIN = __ENV.STUDENT_LOGIN || "";
const STUDENT_PASSWORD = __ENV.STUDENT_PASSWORD || "";
const ADMIN_LOGIN = __ENV.ADMIN_LOGIN || "";
const ADMIN_PASSWORD = __ENV.ADMIN_PASSWORD || "";
const PRINTED_QR_TOKEN = __ENV.PRINTED_QR_TOKEN || __ENV.QR_TOKEN || "";
const SCAN_ACCESS_POINT = __ENV.SCAN_ACCESS_POINT || "PORTARIA";

const baselineLatency = new Trend("baseline_req_duration", true);
const baselineErrorRate = new Rate("baseline_req_failed");
const baselineRequests = new Counter("baseline_reqs");

const printedScanLatency = new Trend("printed_scan_req_duration", true);
const printedScanErrorRate = new Rate("printed_scan_req_failed");
const printedScanRequests = new Counter("printed_scan_reqs");

const dynamicReplayErrorRate = new Rate("dynamic_replay_check_failed");
const dynamicReplayChecks = new Counter("dynamic_replay_checks");

const stressLatency = new Trend("stress_req_duration", true);
const stressErrorRate = new Rate("stress_req_failed");
const stressRequests = new Counter("stress_reqs");

export const options = {
  scenarios: {
    baseline_100_concurrent: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "10s", target: 100 },
        { duration: "20s", target: 100 },
        { duration: "5s", target: 0 },
      ],
      gracefulRampDown: "5s",
      exec: "runBaselineScenario",
      tags: { scenario_group: "baseline_100" },
    },
    printed_qr_scan_load: {
      executor: "ramping-vus",
      startTime: "40s",
      startVUs: 0,
      stages: [
        { duration: "5s", target: 50 },
        { duration: "15s", target: 50 },
        { duration: "5s", target: 0 },
      ],
      gracefulRampDown: "5s",
      exec: "runPrintedQrScanScenario",
      tags: { scenario_group: "printed_qr_scan" },
    },
    dynamic_qr_anti_replay: {
      executor: "per-vu-iterations",
      startTime: "70s",
      vus: 1,
      iterations: 5,
      maxDuration: "15s",
      exec: "runDynamicQrAntiReplayScenario",
      tags: { scenario_group: "dynamic_qr_anti_replay" },
    },
    stress_peak_1000_concurrent: {
      executor: "ramping-vus",
      startTime: "90s",
      startVUs: 0,
      stages: [
        { duration: "15s", target: 300 },
        { duration: "15s", target: 1000 },
        { duration: "15s", target: 1000 },
        { duration: "10s", target: 0 },
      ],
      gracefulRampDown: "5s",
      exec: "runStressScenario",
      tags: { scenario_group: "stress_1000" },
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.05"],
    http_req_duration: ["p(95)<500"],
    baseline_req_failed: ["rate<0.05"],
    baseline_req_duration: ["p(95)<500"],
    printed_scan_req_failed: ["rate<0.05"],
    printed_scan_req_duration: ["p(95)<800"],
    dynamic_replay_check_failed: ["rate==0"],
    "http_req_duration{endpoint:health}": ["p(95)<500"],
    "http_req_duration{endpoint:person_me}": ["p(95)<500"],
    "http_req_duration{endpoint:person_detail}": ["p(95)<500"],
    "http_req_duration{endpoint:movimentacao_scan}": ["p(95)<800"],
    "http_req_duration{endpoint:person_login}": ["p(95)<2000"],
  },
};

function buildJsonHeaders(token) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function readJsonField(res, field) {
  try {
    return res.json(field);
  } catch {
    return null;
  }
}

function hasGrantedAccess(res) {
  if (res.status !== 200 && res.status !== 201) {
    return false;
  }
  return readJsonField(res, "status") === true;
}

function requestHealthCheck() {
  const res = http.get(`${BASE_URL}/health`, {
    tags: { endpoint: "health" },
    timeout: "10s",
  });
  const ok = check(res, {
    "health status is 200": (r) => r.status === 200,
  });
  return { res, ok };
}

function scanQrCode(adminToken, qrCodeHash, endpointTag, extraParams = {}) {
  return http.post(
    `${BASE_URL}/api/v1/movimentacao/scan`,
    JSON.stringify({
      qr_code_hash: qrCodeHash,
      local_acesso: SCAN_ACCESS_POINT,
    }),
    {
      headers: buildJsonHeaders(adminToken),
      tags: { endpoint: endpointTag },
      timeout: "10s",
      ...extraParams,
    }
  );
}

function fetchPrintedQrCard(studentToken, adminToken) {
  let printedQrToken = PRINTED_QR_TOKEN || null;
  let studentRegistration = STUDENT_LOGIN;

  if (studentToken) {
    const res = http.get(`${BASE_URL}/api/v1/pessoas/me/printed-qr`, {
      headers: { Authorization: `Bearer ${studentToken}` },
      tags: { endpoint: "setup_printed_qr_me" },
      timeout: "10s",
    });
    if (res.status === 200) {
      studentRegistration = readJsonField(res, "matricula") || studentRegistration;
      if (!printedQrToken) {
        printedQrToken = readJsonField(res, "qr_token");
      }
    }
  }

  if (!printedQrToken && adminToken && studentRegistration) {
    const res = http.get(
      `${BASE_URL}/api/v1/pessoas/${encodeURIComponent(studentRegistration)}/printed-qr`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
        tags: { endpoint: "setup_printed_qr_admin" },
        timeout: "10s",
      }
    );
    if (res.status === 200) {
      printedQrToken = readJsonField(res, "qr_token");
    }
  }

  return { printedQrToken, studentRegistration };
}

function fetchDynamicQrToken(studentToken) {
  const res = http.get(`${BASE_URL}/api/v1/auth/pessoa/me`, {
    headers: { Authorization: `Bearer ${studentToken}` },
    tags: { endpoint: "dynamic_qr_issue" },
    timeout: "10s",
  });
  const qrToken = res.status === 200 ? readJsonField(res, "qr_token") : null;
  return { res, qrToken };
}

export function setup() {
  const healthRes = http.get(`${BASE_URL}/health`, {
    tags: { endpoint: "setup_health" },
    timeout: "10s",
  });
  check(healthRes, {
    "setup health returns 200": (r) => r.status === 200,
  });

  const jsonHeaders = buildJsonHeaders();
  let studentToken = null;
  let adminToken = null;

  if (STUDENT_LOGIN && STUDENT_PASSWORD) {
    const studentLoginRes = http.post(
      `${BASE_URL}/api/v1/auth/pessoa/login`,
      JSON.stringify({ login: STUDENT_LOGIN, senha: STUDENT_PASSWORD }),
      {
        headers: jsonHeaders,
        tags: { endpoint: "setup_student_login" },
        timeout: "10s",
      }
    );
    if (studentLoginRes.status === 200) {
      studentToken = readJsonField(studentLoginRes, "access_token");
    }
  }

  if (ADMIN_LOGIN && ADMIN_PASSWORD) {
    const adminLoginRes = http.post(
      `${BASE_URL}/api/v1/auth/login`,
      JSON.stringify({ login: ADMIN_LOGIN, senha: ADMIN_PASSWORD }),
      {
        headers: jsonHeaders,
        tags: { endpoint: "setup_admin_login" },
        timeout: "10s",
      }
    );
    if (adminLoginRes.status === 200) {
      adminToken = readJsonField(adminLoginRes, "access_token");
    }
  }

  const { printedQrToken, studentRegistration } = fetchPrintedQrCard(
    studentToken,
    adminToken
  );
  http.cookieJar().clear(BASE_URL);

  return {
    studentToken,
    adminToken,
    printedQrToken,
    studentRegistration,
  };
}

function executeMixedRequest(authData) {
  const roll = Math.random();

  if (roll < 0.4 || !authData.studentToken) {
    return requestHealthCheck();
  }

  if (roll < 0.68) {
    const res = http.get(`${BASE_URL}/api/v1/auth/pessoa/me`, {
      headers: { Authorization: `Bearer ${authData.studentToken}` },
      tags: { endpoint: "person_me" },
      timeout: "10s",
    });
    const ok = check(res, {
      "person_me status is 200": (r) => r.status === 200,
    });
    return { res, ok };
  }

  if (roll < 0.8) {
    if (!authData.adminToken || !authData.studentRegistration) {
      return requestHealthCheck();
    }
    const res = http.get(
      `${BASE_URL}/api/v1/pessoas/${encodeURIComponent(authData.studentRegistration)}`,
      {
        headers: { Authorization: `Bearer ${authData.adminToken}` },
        tags: { endpoint: "person_detail" },
        timeout: "10s",
      }
    );
    const ok = check(res, {
      "person_detail status is 200": (r) => r.status === 200,
    });
    return { res, ok };
  }

  if (roll < 0.93) {
    if (!authData.adminToken || !authData.printedQrToken) {
      return requestHealthCheck();
    }
    const res = scanQrCode(
      authData.adminToken,
      authData.printedQrToken,
      "movimentacao_scan"
    );
    const ok = check(res, {
      "movimentacao_scan status is 200 or 201 with granted access": (r) =>
        hasGrantedAccess(r),
    });
    return { res, ok };
  }

  const res = http.post(
    `${BASE_URL}/api/v1/auth/pessoa/login`,
    JSON.stringify({ login: STUDENT_LOGIN, senha: STUDENT_PASSWORD }),
    {
      headers: buildJsonHeaders(),
      tags: { endpoint: "person_login" },
      timeout: "10s",
    }
  );
  http.cookieJar().clear(BASE_URL);
  const ok = check(res, {
    "person_login status is 200": (r) => r.status === 200,
  });
  return { res, ok };
}

export function runBaselineScenario(authData) {
  const { res, ok } = executeMixedRequest(authData);
  baselineRequests.add(1);
  baselineLatency.add(res.timings.duration);
  baselineErrorRate.add(!ok || res.status >= 400 || res.status === 0);
  sleep(0.2);
}

export function runPrintedQrScanScenario(authData) {
  if (!authData.adminToken || !authData.printedQrToken) {
    sleep(0.2);
    return;
  }

  const res = scanQrCode(
    authData.adminToken,
    authData.printedQrToken,
    "movimentacao_scan"
  );
  const ok = check(res, {
    "printed qr scan status is 200 or 201 with granted access": (r) =>
      hasGrantedAccess(r),
  });
  printedScanRequests.add(1);
  printedScanLatency.add(res.timings.duration);
  printedScanErrorRate.add(!ok || res.status >= 400 || res.status === 0);
  sleep(0.2);
}

export function runDynamicQrAntiReplayScenario(authData) {
  if (!authData.adminToken || !authData.studentToken) {
    sleep(0.2);
    return;
  }

  const { res: tokenRes, qrToken } = fetchDynamicQrToken(authData.studentToken);
  const issuedOk = check(tokenRes, {
    "dynamic qr token issued with 200": (r) => r.status === 200 && Boolean(qrToken),
  });
  if (!issuedOk || !qrToken) {
    dynamicReplayChecks.add(1);
    dynamicReplayErrorRate.add(true);
    sleep(0.2);
    return;
  }

  const firstRes = scanQrCode(
    authData.adminToken,
    qrToken,
    "movimentacao_scan_dynamic_first"
  );
  const firstScanOk = check(firstRes, {
    "dynamic qr first scan is 200 or 201 with granted access": (r) =>
      hasGrantedAccess(r),
  });
  if (!firstScanOk) {
    dynamicReplayChecks.add(1);
    dynamicReplayErrorRate.add(true);
    sleep(0.2);
    return;
  }

  const replayRes = scanQrCode(
    authData.adminToken,
    qrToken,
    "movimentacao_scan_dynamic_replay",
    { responseCallback: http.expectedStatuses(409) }
  );
  const replayBlockedOk = check(replayRes, {
    "dynamic qr replay is rejected with 409": (r) => r.status === 409,
  });

  dynamicReplayChecks.add(1);
  dynamicReplayErrorRate.add(!firstScanOk || !replayBlockedOk);
  sleep(0.2);
}

export function runStressScenario(authData) {
  const { res, ok } = executeMixedRequest(authData);
  stressRequests.add(1);
  stressLatency.add(res.timings.duration);
  stressErrorRate.add(!ok || res.status >= 400 || res.status === 0);
  sleep(0.2);
}
