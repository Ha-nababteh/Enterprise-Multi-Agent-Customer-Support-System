# Enterprise Multi-Agent Customer Support System

![Architecture](docs/Enterprise%20Multi-Agent%20Support%20Architecture.png)

An enterprise-style customer support application that combines specialized AI agents, retrieval-augmented generation (RAG), durable conversation state, semantic memory, input guardrails, human approval, and observability.

The project has two web pages and a FastAPI backend: customers chat on one page, and a signed-in reviewer decides on refunds on the other. It is designed as a complete teaching and prototype system, with synthetic orders and policies, but it can be extended to production integrations.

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
- [Using the Application](#using-the-application)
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

**Customer chat.** The assistant answers from the order database and the store policies. A refund request goes to a person, and the answer appears in the same chat.

![Arabic customer chat with a refund request waiting for a reviewer](docs/customer-chat.png)

**Review desk.** A signed-in reviewer sees the request, advice based on store policy, the policy text, and each agent step behind the conversation.

![Review desk showing an $89.00 refund request for ORD-1008](docs/review-desk.png)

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
- **Separate customer chat and review desk**, both responsive, with dark mode
- **Customer accounts**, so people see and change only their own orders and conversations. Guests can still ask about store policy
- **Reviewer sign-in** enforced on the server, so customers cannot approve their own refunds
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
  | Customer chat (/) or review desk (/review)
  v
FastAPI
  |
  +--> Customer sign-in, with orders and conversations limited to their owner
  +--> Reviewer sign-in for the review desk and approvals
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
│   │   ├── language.py          # Arabic detection and order-number parsing
│   │   ├── memory.py            # Pinecone indexes and semantic memory
│   │   ├── customer_auth.py     # Customer passwords and sessions
│   │   ├── limiter.py           # Limit on wrong passwords
│   │   └── reviewer_auth.py     # Reviewer password and session cookie
│   ├── static/
│   │   ├── common.js            # Shared by both pages
│   │   ├── customer.js          # Customer chat
│   │   ├── i18n.js              # English and Arabic interface text
│   │   ├── review.js            # Review desk
│   │   └── style.css            # Styles for both pages
│   ├── templates/
│   │   ├── index.html           # Customer chat
│   │   └── review.html          # Review desk
│   ├── config.py                # Environment-backed settings
│   ├── db.py                    # PostgreSQL schema and operations
│   └── main.py                  # FastAPI application and API routes
├── data/
│   ├── customers.json           # Demo customers and the orders they own
│   ├── orders.json              # Synthetic order seed data
│   └── policies.json            # Company policy seed data
├── docs/
│   ├── Enterprise_Multi_Agent_Customer_Support_Doc.md
│   ├── Enterprise_Multi_Agent_Implementation_Order.md
│   └── Enterprise Multi-Agent Support Architecture.png
├── rails/
│   ├── config.yml               # NeMo configuration
│   └── rails.co                 # NeMo input flow
├── tests/                       # Offline automated tests
├── Dockerfile
├── LICENSE
├── README.md
├── requirements.txt
├── requirements-dev.txt         # Adds the test tools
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

# Password for the review desk
REVIEWER_PASSWORD=choose-a-long-password

# Password shared by the demo customers
DEMO_CUSTOMER_PASSWORD=choose-another-long-password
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
| `REVIEWER_PASSWORD` | For refunds | — | Password for `/review`. Without it nobody can sign in, so refunds stay pending. Changing it ends every session |
| `DEMO_CUSTOMER_PASSWORD` | For orders | — | Password shared by the customers in `data/customers.json`. Without it customers can only chat as guests |

The application exits if `DATABASE_URL` is missing. Pinecone and Bedrock must also be available because policy seeding occurs during startup.

The Pinecone index is serverless and is created automatically if it does not exist. The configured index must use a `1024`-dimension cosine vector space.

---

## Running the Application

Start the FastAPI server:

```bash
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Open:

- Customer chat: http://localhost:8000
- Review desk: http://localhost:8000/review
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

## Using the Application

**As a customer**, open `/` and ask in English or Arabic. Guests can ask about store policy. To ask about an order or request a refund, sign in with `DEMO_CUSTOMER_PASSWORD` and one of the demo accounts:

| Email | Orders |
|---|---|
| `sara@example.com` | ORD-1001, ORD-1002, ORD-1003, ORD-1008 |
| `omar@example.com` | ORD-1004, ORD-1005, ORD-1006, ORD-1007 |
| `lina@example.com` | ORD-1009, ORD-1010 |

An order that belongs to someone else is reported as not found. When a refund needs a person, the chat shows that it is being reviewed, and the answer appears there by itself.

**As a reviewer**, open `/review` and sign in with `REVIEWER_PASSWORD`. Requests appear under **Waiting for you**. Open one to see the conversation, the policy advice and the **Agent activity**, then select **Approve refund** or **Reject**.

To try both sides on one computer, open the two pages in separate windows.

Example flow, signed in as Lina:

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
| `GET` | `/` | Customer chat |
| `GET` | `/review` | Review desk |

### Customer

Guests can call these endpoints, but orders and refunds need a customer session. A conversation that belongs to a customer returns `404` to everyone else.

| Method | Endpoint | Body | Description |
|---|---|---|---|
| `POST` | `/api/login` | `{"email":"...","password":"..."}` | Signs in and sets the session cookie |
| `POST` | `/api/logout` | | Ends the session |
| `GET` | `/api/me` | | The signed-in customer and their orders |
| `POST` | `/api/chat` | `{"question":"...","thread_id":"optional, 16 to 64 characters"}` | Starts or continues a conversation |
| `GET` | `/api/conversation/{thread_id}` | | Messages, and whether a refund is being reviewed |
| `GET` | `/api/health` | | Basic application and index status |
| `GET` | `/api/knowledge` | | Titles of the seeded policy documents |

Example:

```bash
curl -c cookies.txt -X POST http://localhost:8000/api/login \
  -H "Content-Type: application/json" \
  -d '{"email":"sara@example.com","password":"your-demo-password"}'

curl -b cookies.txt -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"question":"Where is ORD-1002?"}'
```

Successful chat response:

```json
{
  "thread_id": "8bd2d84f-1f4e-49ef-9cda-a00a3cece4d0",
  "status": "completed",
  "answer": "Order ORD-1002 status: Delayed. Amount: $129.00.",
  "sign_in": false
}
```

`sign_in` is `true` when a guest asks for something that needs an account.

Response when a refund needs a person. The policy advice is not included:

```json
{
  "thread_id": "8bd2d84f-1f4e-49ef-9cda-a00a3cece4d0",
  "status": "under_review",
  "review": { "order_id": "ORD-1010", "amount": 210.0 }
}
```

### Reviewer

Every endpoint here except sign-in and sign-out returns `401` without a reviewer session.

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/review/login` | Signs in with `{"password":"..."}` and sets the session cookie |
| `POST` | `/api/review/logout` | Clears the session cookie |
| `GET` | `/api/review/desk` | Waiting refunds, recent conversations and orders |
| `GET` | `/api/review/case/{thread_id}` | One conversation with its pending approval, agent steps and facts |
| `POST` | `/api/approve` | Decides a refund with `{"thread_id":"...","approved":true}` |
| `GET` | `/api/events/{thread_id}` | Agent execution event trace |
| `GET` | `/api/memory/{thread_id}` | Explicitly extracted facts for a conversation |
| `GET` | `/api/refund-requests/{thread_id}` | Refund requests and decisions |

---

## Data Model

PostgreSQL tables created by `app/db.py`:

| Table | Purpose |
|---|---|
| `customers` | Demo customers with salted password hashes |
| `customer_sessions` | Digests of active customer session tokens |
| `conversation_owners` | The customer each conversation belongs to |
| `orders` | Synthetic order records, their owner and refund state |
| `messages` | Thread conversation history |
| `events` | Supervisor, agent, approval, and error events |
| `refund_requests` | Pending and completed refund decisions |
| `memory_facts` | Explicitly extracted per-thread facts |
| `knowledge_documents` | Policy source documents |

LangGraph also creates its own PostgreSQL checkpoint tables for durable workflow state.

The seed data is loaded from [data/customers.json](data/customers.json), [data/orders.json](data/orders.json) and [data/policies.json](data/policies.json). Existing orders are never overwritten. Policies are updated from the file each time the server starts, so edit them there.

---

## Memory and RAG

### Policy RAG

Company policy documents are embedded with Amazon Titan and stored in the `company-policy` Pinecone namespace. Each policy message is first rewritten as a full question using the conversation, so follow-ups such as "what is the policy?" find the right passages. Policy questions retrieve the closest passages and the policy agent is instructed to answer only from those passages.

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
- Orders loaded only for the customer who owns them, checked in the database query rather than by the model
- Refund decisions and internal data only for a signed-in reviewer
- Expiring, HTTP-only session cookies, and a limit on wrong passwords
- Pending-approval lock preventing another chat message in the same thread
- Policy answers grounded in retrieved passages
- Memory answers grounded in explicit facts and history
- Event logging for blocked requests and workflow failures

Guardrails are only part of a production security strategy. Add customer registration and password reset, individual reviewer accounts, rate limits, secret management, audit logging, tenant isolation, and network controls before exposing the system publicly.

---

## Human-in-the-Loop Refund Flow

The refund workflow pauses at the approval node instead of deciding automatically.

```text
Customer request
  -> Create or reuse pending refund request
  -> LangGraph interrupt
  -> Customer sees that a person is reviewing the request
  -> Signed-in reviewer approves or rejects on the review desk
  -> Resume workflow
  -> Update refund request and order state
  -> The answer appears in the customer chat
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

The review desk shows these steps under **Agent activity**. A signed-in reviewer can also read them from `GET /api/events/{thread_id}`.

When `RIUS_API_KEY` is configured, the application initializes GlassFlow Rius at startup and observes chat and approval operations. Set `RIUS_CAPTURE_CONTENT=true` only when content capture is approved by your privacy and security policy.

---

## Testing and Verification

### Automated tests

```bash
pip install -r requirements-dev.txt
python -m pytest tests
```

The tests run offline, without a database or cloud keys. They check that customers cannot see each other's orders, reach internal data or approve refunds, that sessions cannot be forged, and that messages take the right path through the agents. They do not measure the quality of model replies.

### Run the Bedrock chat smoke test

```bash
python test.py
```

This sends a simple capital-of-France question to the configured Bedrock chat model.

### Recommended API checks

```bash
# Health
curl http://localhost:8000/api/health

# Sign in as a demo customer
curl -c cookies.txt -X POST http://localhost:8000/api/login \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"sara@example.com\",\"password\":\"your-demo-password\"}"

# Order lookup
curl -b cookies.txt -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Where is ORD-1002?\"}"

# Policy lookup
curl -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"What is the damaged item policy?\"}"

# Refund approval flow
curl -b cookies.txt -X POST http://localhost:8000/api/chat \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Refund ORD-1008\"}"
```

For reliable verification, test:

- Successful and missing order IDs
- Each refund state
- Duplicate pending refund requests
- Rejecting and approving the same request
- Memory isolation between two thread IDs
- One customer asking for another customer's order
- Prompt-injection and secret-disclosure inputs
- Pinecone index recreation
- Database and workflow-checkpoint recovery after restart

---

## Deployment Considerations

Before production deployment:

- Replace the shared demo password with registration, individual passwords and password reset
- Replace the shared reviewer password with individual accounts and roles
- Use HTTPS and a secret manager
- Restrict database and Pinecone network access
- Configure CORS for approved frontend origins
- Add rate limiting and request quotas
- Use a real payment and refund provider
- Replace synthetic order data with an order-management integration
- Add tenant isolation if several stores share the system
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

The conversation is waiting for a reviewer. Sign in at `/review` and decide on the request.

### The review desk says to set `REVIEWER_PASSWORD`

Add it to `.env` and restart the server.

---

## Roadmap

Potential production extensions include:

- Automated tests for model replies
- Customer registration and individual reviewer accounts
- Live payment-provider integration
- Live order and CRM integrations
- Ticket creation and agent handoff
- More languages beyond English and Arabic
- Streaming model responses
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