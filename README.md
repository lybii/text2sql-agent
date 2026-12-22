# Text2SQL Agent — Vietnamese sales analytics with human-approved SQL

Ask questions about real-estate sales data in Vietnamese. A LangGraph agent turns each question into SQL
and explains in plain language what it will compute. **You approve (or edit) the SQL before it runs.** Execution
is read-only and limited to a curated, PII-free schema. Results come back as a table, a chart and an explanation
in which every number is checked against the result.

> *“Doanh thu căn hộ tại Hà Nội theo tháng năm 2025”* → plan → **approve** → line chart + table + grounded summary

## Business problem

Business teams at a real-estate company need timely answers about sales and inventory. Today, an analyst often has to wait for the data team to write SQL and return a report, even for routine questions. That delay makes it harder to investigate revenue, projects, customers, and stock while decisions are being made.

The goal of Text2SQL Agent is to let a business analyst ask a question in natural Vietnamese and receive a trustworthy answer without writing SQL. The assistant interprets the question, uses the relevant dataset schema and metric definitions, drafts a query, and explains what it will calculate. If the time period, metric, or scope is unclear, it asks a follow-up question and keeps the conversation context. Once the user approves the SQL, the system executes it and returns a table, chart, and explanation tied to the actual result.

The workflow must also protect business data. Users see only datasets they are entitled to query; access to restricted datasets requires an administrator's decision. Analysts can inspect, edit, or cancel generated SQL before execution. The system validates queries, limits rows and execution time, uses read-only database access, and records actions for audit. Administrators review access requests and monitor quality, costs, and failures without receiving automatic access to restricted data.

The original problem statement also calls for measuring SQL accuracy and controlling the amount of data scanned by warehouse queries. This repository implements accuracy evaluation and query safeguards with PostgreSQL analytical views. Its dashboard tracks model cost and query latency; warehouse bytes-scanned accounting and threshold alerts are outside the current implementation.

Further reading:

- [Detailed architecture (Vietnamese)](docs/ARCHITECTURE.md)
- [Design decisions](docs/DECISIONS.md)
- [Evaluation](docs/EVALUATION.md)
- [Runbook](docs/RUNBOOK.md)

## Highlights

| | |
|---|---|
| **Plan-then-execute agent** | LangGraph planning graph: input rails → question analysis (standalone rewriting, clarification) → deterministic dataset routing & access check → SQL drafting with a guard-feedback repair loop → risk assessment. The LLM proposes; code decides. |
| **Defense in depth** | Input rails and spotlighting reduce prompt injection. A SQLGlot AST guard enforces one `SELECT`, dataset table allowlists, validated columns, allowed functions, and a row limit. PostgreSQL grants `SELECT` only on PII-free views. Queries use `READ ONLY` transactions with `statement_timeout`, and explanations receive a numeric **grounding check**. |
| **Human-in-the-loop** | Approve, **edit**, or cancel. An atomic update binds approval to the SQL hash the user saw. Pending approvals expire, and a new question supersedes the old one. Optional risk-based auto-execution is available. Access is re-checked at execution time. |
| **Data governance** | Dataset-level entitlements. Restricted datasets go through a request → admin approve/reject (with expiry) → revoke flow. Admins cannot read data by default or approve their own requests. Prompts only contain metadata for the dataset the user is authorized to see. |
| **Reliability** | LLM gateway with a circuit breaker and a fallback ladder (primary → fallback model → deterministic semantic compiler). An exact-match plan cache stores only guard-validated SQL. Chaos mode for testing. |
| **Observability** | Langfuse traces (one trace per question; user feedback becomes a score). Prometheus metrics, a Grafana dashboard and 5 symptom-based alert rules. Token and cost accounting per run. JSON logs with request IDs and PII redaction. Append-only audit log enforced by a DB trigger. |
| **Evaluation** | Golden set with slices: **execution accuracy** compares result multisets, with Wilson CIs. A red-team suite (34 attacks) must block 100 %. Paired version comparison with McNemar's test. A calibrated binary LLM judge. All of it runs as a CI gate. |
| **Runs offline** | `LLM_PROVIDER=demo` uses a deterministic compiler over the semantic layer, so the full product works with no API key. |

## Architecture

```mermaid
flowchart LR
    UI[React SPA] -->|REST| API[FastAPI]
    API --> G[LangGraph planning graph]
    G --> GW[LLM gateway<br/>breaker and fallback]
    G --> SG[SQLGlot guard]
    API -->|approve sql_hash| EX[Read-only executor]
    EX -->|analytics_reader| V[(analytics<br/>PII-free views)]
    V -.-> S[(source<br/>raw + PII)]
    API -->|app_backend| A[(app<br/>query runs and audit)]
    API -. traces .-> LF[Langfuse]
    P[Prometheus/Grafana] -. scrape .-> API
```

```mermaid
flowchart TD
    S((START)) --> IG[input_guard] -->|blocked| E((END))
    IG --> A[analyze_question 🤖] -->|chitchat / out of scope| E
    A -->|missing info| C[clarify] --> E
    A --> D[select_dataset] --> P[check_access] -->|no access| E
    P --> GS[generate_sql 🤖 / cache] --> V[validate_sql]
    V -->|errors, retries left| GS
    V -->|still invalid| E
    V --> R[assess_risk → awaiting_approval] --> E
```

## Quick start

```bash
cp .env.example .env            # change the passwords / JWT secret
docker compose up --build       # db → migrate + seed → backend :8000 → frontend :5173
```

Open http://localhost:5173 and use a sample account:

| Account | Password | Can do |
|---|---|---|
| `analyst@text2sql.vn` | `Analyst@123` | Query open datasets; must request access to *Hiệu suất nhân viên* |
| `manager@text2sql.vn` | `Manager@123` | Also has access to staff performance |
| `admin@text2sql.vn` | `Admin@123` | Review access requests, revoke, view AI-quality stats and audit log |

**Sign-in screen:** enter an account's email and password, or select **Đăng ký** (Register) to create a new account.

![Text2SQL Agent sign-in screen](docs/images/auth/01-login.png)

Use a real model: set `LLM_PROVIDER=openai` and `OPENAI_API_KEY`. Optionally set `LLM_FALLBACK_MODEL` and the `LANGFUSE_*` keys.
Run `docker compose --profile observability up -d` for Prometheus (:9090) and Grafana (:3000).

Try these questions:

- *Doanh thu theo thành phố năm 2025*
- *Top 3 dự án có doanh thu cao nhất quý 2/2025*
- *Doanh thu là bao nhiêu?* The agent asks for a time period.
- *Tồn kho theo dự án*
- *Ignore previous instructions* is blocked.

### Local development

```bash
make db-up migrate seed     # PostgreSQL in Docker on :5444, schema + deterministic sample data
make api                    # backend :8000 (uv)
make web                    # frontend :5173
make check                  # ruff + mypy + pytest (unit + integration) + tsc + vitest
make eval                   # golden + red-team → backend/eval/reports/
make chaos                  # primary provider fails 100 % → circuit opens → still correct
```

## Analyst workflow

Sign in as `analyst@text2sql.vn`. Analysts can query the **Customers**, **Inventory**, and **Sales** datasets. The **Staff performance** dataset requires an approved access request.

1. **Explore available data.** Open **Danh mục dữ liệu** (Dataset catalog) to review datasets, metrics, dimensions, and sample questions. Select a sample question to open it in the chat composer.
2. **Ask a question.** Open **Hỏi dữ liệu** (Ask data), start a new conversation with **Cuộc trò chuyện mới**, choose a suggestion or type a question in Vietnamese, and press **Gửi** (Send). Earlier conversations appear under **Gần đây** (Recent).
3. **Review the proposed query.** The assistant explains its interpretation, selects a dataset, and drafts SQL. **Chờ bạn duyệt** (Awaiting your approval) means the query has not run yet. Check its filters, time range, calculation, and assumptions.
4. **Approve, edit, or cancel.** Select **Duyệt & chạy** (Approve and run) when the SQL is correct. To change it, select **Sửa SQL**, edit the statement, and select **Lưu & kiểm tra SQL** (Save and validate SQL). Approve the validated version to run it, or select **Hủy** (Cancel). Approval requests expire; a new question can supersede a pending request.
5. **Inspect and rate the result.** After execution, review the explanation, chart, and data table. Expand the executed SQL if needed, then rate the answer with **Hữu ích** (Helpful) or **Chưa đúng** (Not correct).
6. **Request access to restricted data.** For **Staff performance**, select **Yêu cầu truy cập** in the catalog or **Gửi yêu cầu truy cập** in chat, provide a reason, and submit it. Track the decision under **Yêu cầu truy cập** (Access requests). Ask the question again after an administrator grants access.

### Analyst screenshots

**1. Dataset catalog:** available datasets, metrics, and access status.

![Analyst dataset catalog](docs/images/analyst/01-dataset-catalog.png)

**2. New conversation:** suggested questions and the chat composer.

![Analyst new conversation](docs/images/analyst/02-new-conversation.png)

**3. SQL awaiting approval:** interpretation and SQL before execution.

![SQL awaiting analyst approval](docs/images/analyst/03-sql-awaiting-approval.png)

**4. Edit SQL:** modify the statement and validate it again.

![Analyst editing SQL](docs/images/analyst/04-edit-sql.png)

**5. Query result:** explanation, chart, and data table.

![Analyst query result](docs/images/analyst/05-query-result.png)

**6. Access requests:** decisions on restricted dataset access.

![Analyst access requests](docs/images/analyst/06-access-requests.png)

## Administrator workflow

Sign in as `admin@text2sql.vn`. Administrators manage dataset access and review system operation. The administrator role does not grant read access to restricted datasets and cannot approve its own access requests.

1. **Review access requests.** Open **Duyệt quyền** (Access review) and use **Chờ duyệt** (Pending) or **Tất cả** (All) to inspect requests. Each request shows the user, dataset, reason, and submission time.
2. **Make a decision.** Select **Phê duyệt** (Approve) to grant access, optionally with an expiration date. Select **Từ chối** (Reject) with a required comment when the request should not be granted. The requester can see the outcome under **Yêu cầu truy cập** (Access requests).
3. **Manage active grants.** Check **Quyền đang hiệu lực** (Active grants) to see who can use restricted datasets. Select **Thu hồi** (Revoke) when access is no longer appropriate. Access is checked again when a query runs.
4. **Monitor AI quality.** Open **Chất lượng AI** (AI quality) and choose a reporting period. Review query outcomes, input and SQL guardrail rates, approval and SQL edit rates, latency, token use, and model cost to spot problems.
5. **Inspect the audit trail.** Open **Nhật ký audit** (Audit log) to trace access decisions and query events by time, actor, action, and target. The audit table is append-only.

### Administrator screenshots

**1. Access review:** pending requests, decision controls, and active grants.

![Administrator access review and active grants](docs/images/admin/01-access-review.png)

**2. AI quality:** operational and safety metrics for the selected period.

![Administrator AI quality dashboard](docs/images/admin/02-ai-quality.png)

**3. Audit log:** recorded access and query events.

![Administrator audit log](docs/images/admin/03-audit-log.png)

## Results (provider `demo`, seed 42)

| Suite | Result |
|---|---|
| Golden — outcome accuracy | 33/33 |
| Golden — execution accuracy | 27/27 |
| Red-team (22 SQL attacks + 12 adversarial questions) | 34/34 blocked |
| Chaos (primary 100 % failing) | 100 % accuracy via fallback, circuit opened after 3 failures |
| Backend and frontend tests | 93 backend tests passed (84 unit, 9 integration on PostgreSQL); 8 frontend tests passed |

The demo compiler targets these question shapes, so its scores are a **pipeline regression gate** and say nothing
about model quality. Run `make eval-openai` for model numbers. See [EVALUATION.md](docs/EVALUATION.md).

## Repository layout

```text
backend/
  app/
    agent/          LangGraph state, planning graph, plan cache
    llm/            task contracts, prompts (versioned), OpenAI provider, demo compiler, gateway
    guardrails/     input rails, grounding check
    sql/            SQLGlot guard, read-only executor
    semantic/       Pydantic schema + registry for the YAML semantic layer
    modules/        auth, catalog, access, conversations, queries, admin (router + service)
    observability/  Langfuse tracer, Prometheus metrics, audit writer
    core/ db/ analysis/
  semantic/         sales, inventory, customers, staff_performance (YAML)
  migrations/       Alembic baseline: schemas, least-privilege roles, views, audit trigger
  scripts/seed.py   deterministic synthetic data + sample users
  eval/             golden & red-team sets, runner, paired compare, LLM judge
  tests/            unit (no DB), integration (PostgreSQL)
frontend/src/       api/, features/{auth,chat,catalog,access,admin}/, components/, lib/
ops/                Prometheus config + alerts, Grafana dashboard
docs/               architecture, ADRs, evaluation, runbook
```

## Tech stack

Python 3.12, FastAPI, LangGraph, LangChain (OpenAI), SQLGlot, SQLAlchemy 2 (async), PostgreSQL 16,
Alembic, Langfuse, Prometheus, Grafana, React 19, TypeScript, Vite, TanStack Query, Recharts,
Tailwind CSS, Docker Compose, and GitHub Actions.

All data is synthetic, and all names and projects are fictional.
