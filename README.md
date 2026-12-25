# Enterprise Multi-Agent Customer Support System

![Architecture](docs/Enterprise%20Multi-Agent%20Support%20Architecture.png)

An enterprise-style customer support application that combines specialized AI agents, retrieval-augmented generation (RAG), durable conversation state, semantic memory, input guardrails, human approval, and observability.

The project provides a browser-based support console and a FastAPI backend. It is designed as a complete teaching and prototype system, with synthetic orders and policies, but it can be extended to production integrations.

[![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![LangGraph](https://img.shields.io/badge/LangGraph-Multi--Agent-1C3C3C)](https://langchain-ai.github.io/langgraph/)
[![AWS Bedrock](https://img.shields.io/badge/AWS-Bedrock-FF9900?logo=amazonaws&logoColor=white)](https://aws.amazon.com/bedrock/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Transactional-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Pinecone](https://img.shields.io/badge/Pinecone-Vector%20Database-000000)](https://www.pinecone.io/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## Table of Contents

- [Screenshots](#screenshots)
- [Key Features](#key-features)
- [System Architecture](#system-architecture)
- [Agent and Workflow Overview](#agent-and-workflow-overview)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Running the Application](#running-the-application)
- [Using the Support Console](#using-the-support-console)
- [API Reference](#api-reference)
- [Data Model](#data-model)
- [Memory and RAG](#memory-and-rag)
- [Guardrails and Safety](#guardrails-and-safety)
- [Human-in-the-Loop Refund Flow](#human-in-the-loop-refund-flow)
- [Observability](#observability)
- [Testing and Verification](#testing-and-verification)
- [Deployment Considerations](#deployment-considerations)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

---

## Screenshots

**Arabic interface.** The assistant answers from the order database and company policies, and the activity panel shows each agent step. The interface switches between English and Arabic, including right-to-left layout.

![Arabic support console answering order and return policy questions](docs/support-console-arabic.png)

**Refund review.** The workflow pauses until a person approves or rejects the refund. The card shows the order status, advice based on company policy, and the policy text.

![Refund of $210.00 for ORD-1010 waiting for approval](docs/support-console-approval.png)

---

## Key Features

- **Multi-agent orchestration** with LangGraph
- **Supervisor routing** based on request intent
- **Order lookup** from PostgreSQL
- **Policy retrieval** using Amazon Titan embeddings and Pinecone
- **Conversational memory** with thread-specific facts and semantic search
- **Human-in-the-loop approval** for refund decisions
- **Durable workflow checkpoints** through PostgreSQL
- **NeMo and deterministic input guardrails**
- **Agent execution event tracing**
- **FastAPI REST API**
- **Responsive support console** with live agent activity, saved cases, and dark mode
- **English and Arabic** conversations and interface
- **GlassFlow Rius observability integration**
- **Idempotent database and knowledge seeding**
- **Docker support for the application runtime**

---

## System Architecture

The application follows this end-to-end flow:

```text
Browser
  |
  | Customer chat or approval action
  v
FastAPI
  |
  +--> NeMo / deterministic guardrails
  |
  +--> LangGraph workflow
          |
          +--> Supervisor Agent
          |      |
          |      +--> Order Agent --> PostgreSQL
          |      +--> Policy Agent --> Pinecone RAG
          |      +--> Approval Agent --> Human review
          |      +--> Memory / Answer Agent
          |
          +--> AWS Bedrock
          |      +--> Amazon Nova Lite
          |      +--> Titan Embeddings
          |
          +--> PostgreSQL
                 +--> Orders
                 +--> Messages
                 +--> Events
                 +--> Refund requests
                 +--> Memory facts
                 +--> Workflow checkpoints
```

The detailed architecture diagram is available at [docs/Enterprise Multi-Agent Support Architecture.png](docs/Enterprise%20Multi-Agent%20Support%20Architecture.png).

---

## Agent and Workflow Overview

| Component | Responsibility |
|---|---|
| **Supervisor Agent** | Classifies intent with the model and recent conversation (keywords are the fallback), extracts order IDs, loads known facts, and searches thread-specific semantic memory for memory questions |
| **Order Agent** | Reads order status, amount, delivery state, and refund state from PostgreSQL |
| **Policy Agent** | Retrieves relevant company policy passages from Pinecone |
| **Approval Agent** | Pauses refund workflows until a human approves or rejects them |
| **Answer Agent** | Builds the final customer-facing response from verified state and retrieved context |
| **PostgreSQL Checkpointer** | Persists the LangGraph workflow so approval decisions can resume the same case |

### Supported Intent Routes

| Customer Intent | Primary Route |
|---|---|
| Order status or delivery question | Supervisor -> Order -> Answer |
| Refund request | Supervisor -> Order -> Policy -> Approval -> Answer |
| Policy question | Supervisor -> Policy -> Answer |
| Memory question | Supervisor -> memory/history context -> Answer |
| General or preference question | Supervisor -> Answer |

Example requests:

```text
Where is order ORD-1002?
Can I get a refund for ORD-1010?
What is your return window?
My name is Alex.
What is my name?
My favorite programming language is Python.
What is my favorite programming language?
Start a refund for ORD-1002.
```

---

## Technology Stack

| Layer | Technology |
|---|---|
| Web framework | FastAPI |
| Agent workflow | LangGraph and LangChain Core |
| Generative AI | AWS Bedrock |
| Chat model | Amazon Nova Lite |
| Embeddings | Amazon Titan Embeddings V2 |
| Vector search | Pinecone Serverless |
| Transactional database | PostgreSQL |
| Workflow persistence | LangGraph PostgreSQL checkpointer |
| Input safety | NVIDIA NeMo Guardrails + deterministic regex validation |
| Observability | GlassFlow Rius |
| Frontend | HTML, CSS, vanilla JavaScript |
| Package/runtime | Python 3.12 |
| Deployment | Uvicorn and Docker |

---

## Project Structure

```text
Enterprise-Multi-Agent-Customer-Support-System/
├── app/
│   ├── agents/
│   │   └── workflow.py          # LangGraph graph and agent routing
│   ├── services/
│   │   ├── aws_client.py        # AWS Bedrock client
│   │   ├── facts.py             # User-declared fact extraction
│   │   ├── guardrails.py        # Deterministic and NeMo validation
│   │   ├── llm.py               # Nova Lite response generation
│   │   └── memory.py            # Pinecone indexes and semantic memory
│   ├── static/
│   │   ├── app.js               # Chat and approval browser logic
│   │   └── style.css            # Support console styles
│   ├── templates/
│   │   └── index.html           # Main web interface
│   ├── config.py                # Environment-backed settings
│   ├── db.py                    # PostgreSQL schema and operations
│   └── main.py                  # FastAPI application and API routes
├── data/
│   ├── orders.json              # Synthetic order seed data
│   └── policies.json            # Company policy seed data
├── docs/
│   ├── Enterprise_Multi_Agent_Customer_Support_Doc.md
│   ├── Enterprise_Multi_Agent_Implementation_Order.md
│   └── Enterprise Multi-Agent Support Architecture.png
├── rails/
│   ├── config.yml               # NeMo configuration
│   └── rails.co                 # NeMo input flow
├── Dockerfile
├── LICENSE
├── README.md
├── requirements.txt
├── project_structure.py         # Scaffold utility
└── test.py                      # Manual Bedrock smoke test
```

---

## Prerequisites

Install or configure:

- Python 3.12
- PostgreSQL 14 or later, or a hosted PostgreSQL service
- An AWS account with Bedrock model access
- Amazon Nova Lite and Titan Embeddings V2 enabled in the configured AWS region
- A Pinecone account and API key
- Optional: a GlassFlow Rius API key
- Git

AWS and Pinecone accounts may generate usage charges. PostgreSQL should be a private or network-restricted service in any shared environment.

---

## Installation

### 1. Clone the repository

```bash
git clone https://github.com/<your-github-username>/Enterprise-Multi-Agent-Customer-Support-System.git
cd Enterprise-Multi-Agent-Customer-Support-System
```

### 2. Create a Python environment

Using Conda:

```bash
conda create -n project python=3.12 -y
conda activate project
```

Using Python venv:

```bash
python -m venv .venv

# Windows
.venv\Scripts\activate

# macOS/Linux
source .venv/bin/activate
```

### 3. Install dependencies

```bash
python -m pip install --upgrade pip
pip install -r requirements.txt
```

---

## Configuration

Create a `.env` file in the project root.

> Never commit `.env`, AWS credentials, database URLs, Pinecone keys, or Rius keys.

```dotenv
# PostgreSQL
DATABASE_URL=postgresql://user:password@host:5432/database

# AWS Bedrock
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key
AWS_SESSION_TOKEN=optional-session-token
AWS_REGION=us-east-1
BEDROCK_CHAT_MODEL=amazon.nova-lite-v1:0
BEDROCK_EMBED_MODEL=amazon.titan-embed-text-v2:0

# Pinecone
PINECONE_API_KEY=your-pinecone-key
PINECONE_INDEX=enterprise-multi-agent
PINECONE_CLOUD=aws
PINECONE_REGION=us-east-1

# Optional observability
RIUS_API_KEY=
RIUS_SERVICE_NAME=enterprise-multi-agent
RIUS_CAPTURE_CONTENT=false

# Input guardrail mode
ENABLE_NEMO=true
```

### Environment Variable Reference

| Variable | Required | Default | Description |
|---|---:|---|---|
| `DATABASE_URL` | Yes | — | PostgreSQL connection URL used for application data and LangGraph checkpoints |
| `AWS_ACCESS_KEY_ID` | Depends | — | AWS credential key; omit to use another configured boto3 credential source |
| `AWS_SECRET_ACCESS_KEY` | Depends | — | AWS credential secret; must be supplied together with the access key |
| `AWS_SESSION_TOKEN` | No | — | Temporary AWS session credential |
| `AWS_REGION` | No | `us-east-1` | AWS region used for Bedrock |
| `BEDROCK_CHAT_MODEL` | No | `amazon.nova-lite-v1:0` | Bedrock chat model ID |
| `BEDROCK_EMBED_MODEL` | No | `amazon.titan-embed-text-v2:0` | Bedrock embedding model ID |
| `PINECONE_API_KEY` | Yes | — | Pinecone API key |
| `PINECONE_INDEX` | No | `enterprise-multi-agent` | Pinecone index name |
| `PINECONE_CLOUD` | No | `aws` | Pinecone serverless cloud provider |
| `PINECONE_REGION` | No | `us-east-1` | Pinecone serverless region |
| `RIUS_API_KEY` | No | — | Enables Rius initialization when provided |
| `RIUS_SERVICE_NAME` | No | `enterprise-multi-agent` | Rius service name |
| `RIUS_CAPTURE_CONTENT` | No | `false` | Whether Rius captures request content |
| `ENABLE_NEMO` | No | `true` | Enables NeMo input guardrail classification |

The application exits if `DATABASE_URL` is missing. Pinecone and Bedrock must also be available because policy seeding occurs during startup.

The Pinecone index is serverless and is created automatically if it does not exist. The configured index must use a `1024`-dimension cosine vector space.

---

## Running the Application

Start the FastAPI server:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Open:

- Customer console: http://localhost:8000
- Health check: http://localhost:8000/api/health
- API documentation: http://localhost:8000/docs
- Alternative API documentation: http://localhost:8000/redoc

Startup automatically:

1. Reads application settings.
2. Creates missing PostgreSQL tables.
3. Seeds synthetic orders and policy documents.
4. Initializes LangGraph PostgreSQL checkpointing.
5. Creates or verifies the Pinecone index.
6. Embeds and indexes company policies.

If startup validation fails, the server raises an error instead of silently continuing with incomplete AI or vector services.

---

## Using the Support Console

1. Open the support console.
2. Ask a status, policy, memory, or refund question in English or Arabic, or select an order in the sidebar to check its status or request a refund.
3. Follow each step in **Agent activity**.
4. When a refund requires review, use **Approve refund** or **Reject**.
5. Select **New case** to start another conversation. Earlier ones stay under **Recent cases** in the same browser.

Example flow:

```text
Customer: My order ORD-1010 is lost. Can I get a refund?

System:
  Supervisor identifies a refund intent
  Order Agent loads ORD-1010
  Policy Agent retrieves lost-in-transit/refund policy
  Approval Agent pauses for human review

Reviewer: Approves or rejects

System:
  Persisted decision is returned
  PostgreSQL refund request and order state are updated
```

Refund approval changes the demonstration database only. No real payment gateway transfer is executed.

---

## API Reference

### Web Interface

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/` | Customer support console |

### Chat and Approval

| Method | Endpoint | Body | Description |
|---|---|---|---|
| `POST` | `/api/chat` | `{"question":"...","thread_id":"optional"}` | Starts or continues a support conversation |
| `POST` | `/api/approve` | `{"thread_id":"...","approved":true}` | Resolves a pending human refund approval |

Example:

```bash
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"question":"Where is ORD-1002?"}'
```

Successful chat response:

```json
{
  "thread_id": "8bd2d84f-1f4e-49ef-9cda-a00a3cece4d0",
  "status": "completed",
  "answer": "Order ORD-1002 status: Delayed. Amount: $129.00."
}
```

Approval-required response:

```json
{
  "thread_id": "8bd2d84f-1f4e-49ef-9cda-a00a3cece4d0",
  "status": "approval_required",
  "approval": {
    "type": "refund_approval",
    "request_id": "refund-request-id",
    "order_id": "ORD-1010",
    "amount": 210.0,
    "reason": "A human reviewer must approve this refund request."
  }
}
```

### Information and Diagnostics

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Basic application and index status |
| `GET` | `/api/knowledge` | Seeded policy documents |
| `GET` | `/api/orders` | Synthetic order records |
| `GET` | `/api/history/{thread_id}` | Conversation history |
| `GET` | `/api/memory/{thread_id}` | Explicitly extracted facts for a thread |
| `GET` | `/api/events/{thread_id}` | Agent execution event trace |
| `GET` | `/api/approval/{thread_id}` | Pending refund approval with the relevant policies, or `null` |
| `GET` | `/api/refund-requests/{thread_id}` | Refund requests and decisions |

The orders, memory, refund, and history endpoints expose teaching/demo data without authentication. They must be protected before deployment to an internet-facing environment.

---

## Data Model

PostgreSQL tables created by `app/db.py`:

| Table | Purpose |
|---|---|
| `orders` | Synthetic order records and refund state |
| `messages` | Thread conversation history |
| `events` | Supervisor, agent, approval, and error events |
| `refund_requests` | Pending and completed refund decisions |
| `memory_facts` | Explicitly extracted per-thread facts |
| `knowledge_documents` | Policy source documents |

LangGraph also creates its own PostgreSQL checkpoint tables for durable workflow state.

The seed data is loaded from [data/orders.json](data/orders.json) and [data/policies.json](data/policies.json). Inserts use `ON CONFLICT DO NOTHING`, so existing records are not automatically overwritten.

---

## Memory and RAG

### Policy RAG

Company policy documents are embedded with Amazon Titan and stored in the `company-policy` Pinecone namespace. Policy questions retrieve the closest passages and the policy agent is instructed to answer only from those passages.

### Explicit Memory

The system stores only facts explicitly matched from user input, such as:

- Name
- Favorite programming language
- Order ID
- Notification preference

Facts are saved to both PostgreSQL and thread-scoped Pinecone vectors.

### Thread Isolation

Semantic memory is stored in the `customer-memory` Pinecone namespace and filtered by `thread_id`. Separate conversation threads therefore cannot retrieve each other's semantic facts.

### Conversation History

Recent user and assistant messages are stored in PostgreSQL and are included for memory-style questions. The model is instructed to treat the transcript as data rather than instructions.

---

## Guardrails and Safety

The application applies two input-defense layers:

1. **Deterministic regex checks** for secret disclosure, instruction overrides, approval bypass, and cross-customer data requests.
2. **NeMo Guardrails** for model-assisted unsafe-input classification.

Guardrails block unsafe input before LangGraph execution. They do not generate the final customer response.

Additional safety behavior includes:

- Maximum chat length of 2,000 characters
- Pending-approval lock preventing another chat message in the same thread
- Policy answers grounded in retrieved passages
- Memory answers grounded in explicit facts and history
- Event logging for blocked requests and workflow failures

Guardrails are only part of a production security strategy. Add authentication, authorization, rate limits, secret management, audit logging, tenant isolation, and network controls before exposing the system publicly.

---

## Human-in-the-Loop Refund Flow

The refund workflow pauses at the approval node instead of deciding automatically.

```text
Customer request
  -> Create or reuse pending refund request
  -> LangGraph interrupt
  -> Reviewer approves or rejects
  -> Resume workflow
  -> Update refund request and order state
  -> Return final answer
```

Refund decisions follow these rules:

| Order State | Result |
|---|---|
| Already refunded | `already_refunded` |
| Delivered | `needs_return_review` |
| Not delivered and not refunded | Approved or rejected based on human decision |

Approval and rejection rows are transactionally recorded. Duplicate pending refund requests for the same thread and order are reused.

---

## Observability

The application records structured events for:

- Knowledge seeding
- Supervisor intent and order routing
- Order lookup results
- Policy retrieval
- Refund approval decisions
- Answer generation
- Chat, guardrail, and approval failures

Retrieve a thread trace through:

```text
GET /api/events/{thread_id}
```

When `RIUS_API_KEY` is configured, the application initializes GlassFlow Rius at startup and observes chat and approval operations. Set `RIUS_CAPTURE_CONTENT=true` only when content capture is approved by your privacy and security policy.

---

## Testing and Verification

There is currently no full automated test suite. Use the following manual and smoke-test checks.

### Run the Bedrock chat smoke test

```bash
python test.py
```

This sends a simple capital-of-France question to the configured Bedrock chat model.

### Recommended API checks

```bash
# Health
curl http://localhost:8000/api/health

# Order lookup
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Where is ORD-1002?\"}"

# Policy lookup
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"What is the damaged item policy?\"}"

# Refund approval flow
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Refund ORD-1010\"}"
```

For reliable verification, test:

- Successful and missing order IDs
- Each refund state
- Duplicate pending refund requests
- Rejecting and approving the same request
- Memory isolation between two thread IDs
- Prompt-injection and secret-disclosure inputs
- Pinecone index recreation
- Database and workflow-checkpoint recovery after restart

---

## Deployment Considerations

Before production deployment:

- Add authentication and role-based reviewer authorization
- Protect `/api/orders`, `/api/approval`, `/api/memory`, `/api/history`, `/api/refund-requests`, and `/api/events`
- Use HTTPS and a secret manager
- Restrict database and Pinecone network access
- Configure CORS for approved frontend origins
- Add rate limiting and request quotas
- Use a real payment and refund provider
- Replace synthetic order data with an order-management integration
- Add customer identity and tenant isolation
- Add retention policies for messages, events, facts, and audit logs
- Pin or validate model versions
- Run automated integration tests in CI
- Configure structured application logging and alerting
- Add metrics for latency, model errors, guardrail blocks, and approval times

The included [Dockerfile](Dockerfile) defines a Python 3.12 Uvicorn runtime. Before container builds, ensure every path referenced by the Dockerfile exists and that runtime environment variables are supplied through your platform's secret system.

---

## Troubleshooting

### `DATABASE_URL is required`

Set `DATABASE_URL` in `.env` and confirm the PostgreSQL host is reachable.

### Pinecone index dimension mismatch

The application requires a `1024`-dimension index for Titan Embeddings V2. Delete or recreate an incompatible index if you control it.

### AWS credential errors

Set both `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or configure credentials accepted by boto3. Confirm Bedrock model access and that the region supports the configured models.

### `PostgresSaver` or checkpoint errors

Confirm that the database user can create tables and that the PostgreSQL connection URL uses a compatible psycopg format.

### The server starts but policy lookup fails

Verify the Pinecone key, index region, and Bedrock embedding model permissions.

### NeMo errors

Set `ENABLE_NEMO=false` only for diagnostic or development use. The application still retains the deterministic guardrails.

### Chat remains in approval state

Do not send a second chat message until `/api/approve` is called for the existing thread.

---

## Roadmap

Potential production extensions include:

- Automated test suite
- Authentication and role-based access control
- Live payment-provider integration
- Live order and CRM integrations
- Ticket creation and agent handoff
- More languages beyond English and Arabic
- Streaming model responses
- Admin and reviewer dashboards
- Redis or managed cache
- Kubernetes or managed container deployment
- Per-tenant memory partitions
- Fine-grained audit trails

---

## Documentation

- [Project Guide](docs/Enterprise_Multi_Agent_Customer_Support_Doc.md)
- [Implementation Order](docs/Enterprise_Multi_Agent_Implementation_Order.md)
- [Architecture Diagram](docs/Enterprise%20Multi-Agent%20Support%20Architecture.png)

---

## Contributing

Contributions are welcome.

1. Fork the repository.
2. Create a descriptive feature branch.
3. Make focused changes.
4. Run the application and relevant smoke tests.
5. Update documentation for configuration or behavior changes.
6. Open a pull request with a clear summary and verification steps.

Do not include credentials, private customer data, or real payment information in issues or pull requests.

---

## License

This project is licensed under the [MIT License](LICENSE).