# FlowForge

FlowForge is a MERN workflow automation application for creating, publishing, and running visual business workflows. It gives teams a shared way to describe a process, route work through tasks and approvals, branch on conditions, and inspect what happened during an execution.

## The problem

Processes managed through ad hoc scripts, spreadsheets, or manual hand-offs can be hard to standardize and track. FlowForge brings the process definition and its run history together: users build a workflow visually, publish a version, and review execution progress and approval decisions from the application.

## Features

- Account registration and login using JWT authentication. The backend models `user` and `admin` roles and provides role-authorization middleware; API resources also enforce ownership and assigned-approver checks.
- Visual workflow builder for creating and editing workflows.
- Five node types: **Start**, **Task**, **Approval**, **Condition**, and **End**.
- Save workflows as drafts, validate and publish them, and run published workflows.
- Workflow execution engine with progress tracking and per-node logs.
- Execution history and an execution detail view.
- Approval inbox for assigned pending approvals, with approve and reject actions.

Resolved Approval nodes expose a Boolean `context.approved` value to later Condition nodes. It reflects the most recently resolved Approval node, so workflows with multiple approvals cannot use this shared field to distinguish each node's result.

## Technology stack

| Area | Technologies |
| --- | --- |
| Frontend | React, Vite, React Router, Tailwind CSS, `@xyflow/react`, Axios |
| Backend | Node.js, Express, Mongoose |
| Database | MongoDB |
| Authentication | JSON Web Tokens (`jsonwebtoken`), password hashing with `bcryptjs` |

## Architecture

- **Frontend (`frontend/`)** is a React single-page application. It calls the backend through a shared Axios client. During development, Vite proxies `/api` requests to `http://localhost:5000`.
- **Backend (`backend/`)** is an Express JSON API. Routes use authentication middleware and controllers for request validation and access checks. Workflow graph validation, execution, and approval behavior are kept in backend services.
- **MongoDB** stores users, workflows, and executions. Mongoose models define the persisted data, and the backend connects before it starts listening for requests.

## Project structure

```text
FlowForge/
├── backend/
│   ├── src/
│   │   ├── config/       # MongoDB connection
│   │   ├── controllers/  # HTTP request handlers
│   │   ├── middleware/   # Authentication, authorization, API errors
│   │   ├── models/       # User, Workflow, Execution
│   │   ├── routes/       # Auth, workflow, execution, approval routes
│   │   ├── services/     # Graph validation, execution, approvals
│   │   └── server.js     # Express setup and startup
│   ├── *Model.test.js
│   ├── *Service.test.js
│   ├── executionApi.test.js
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── api/          # Shared API client
│   │   ├── auth/         # Authentication context
│   │   ├── components/   # Layout, workflow nodes, inspectors
│   │   ├── pages/        # Auth, dashboard, editor, executions, approvals
│   │   ├── App.jsx
│   │   └── styles.css
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── .gitignore
└── README.md
```

## Prerequisites

- Windows 10 or later with PowerShell.
- Node.js 20 or later and npm.
- A MongoDB Atlas cluster, database user, and network access configured for your development machine.

## Local setup

### 1. Configure MongoDB Atlas

In MongoDB Atlas, create a project and cluster, create a database user, and allow your development machine's IP address in Network Access. Copy the cluster connection string and replace its placeholders with your Atlas database user, password, cluster host, and database name. URL-encode special characters in the username or password.

Create `backend\.env` (do not commit it) with these variable names and placeholder values:

```dotenv
MONGO_URI=mongodb+srv://<database-user>:<database-password>@<cluster-host>/<database-name>?retryWrites=true&w=majority
JWT_SECRET=<random-secret-at-least-32-characters-long>
PORT=5000
```

`MONGO_URI` and `JWT_SECRET` are required. `JWT_SECRET` must be at least 32 characters. `PORT` is optional and defaults to `5000`. Keep real connection strings and secrets in your local environment only.

### 2. Install and start the backend

Open a PowerShell terminal at the repository root:

```powershell
Set-Location .\backend
npm install
npm run dev
```

The development server uses Nodemon and starts after MongoDB connects. The API listens on port `5000` by default; `GET http://localhost:5000/` is the health endpoint. For a non-watching Node.js start, use `npm start` from `backend`.

### 3. Install and start the frontend

In a second PowerShell terminal at the repository root:

```powershell
Set-Location .\frontend
npm install
npm run dev
```

Open the Vite URL shown in the terminal (by default, `http://localhost:5173`). The Vite development server proxies API requests to the backend on port `5000`.

## API endpoints

Protected endpoints require `Authorization: Bearer <JWT>`. Workflow operations are limited to the authenticated owner; execution access is limited to the initiator and assigned approvers; pending approvals are scoped to the assigned user.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | API health check. |
| `POST` | `/api/auth/register` | Register an account; returns a JWT and user. |
| `POST` | `/api/auth/login` | Authenticate and return a JWT and user. |
| `GET` | `/api/auth/me` | Return the authenticated user's profile. |
| `POST` | `/api/workflows` | Create a workflow draft. |
| `GET` | `/api/workflows` | List the authenticated user's workflows; accepts `page` and `limit`. |
| `GET` | `/api/workflows/:id` | Get an owned workflow. |
| `PUT` | `/api/workflows/:id` | Update an owned draft. |
| `PATCH` | `/api/workflows/:id/publish` | Validate and publish an owned draft. |
| `DELETE` | `/api/workflows/:id` | Delete an owned draft. |
| `POST` | `/api/executions` | Start a published workflow. JSON body: `{ "workflowId": "<workflow-id>", "input": {} }`; `input` is optional. |
| `GET` | `/api/executions` | List accessible executions; accepts `page` and `limit`. |
| `GET` | `/api/executions/:id` | Get an accessible execution, including status, progress, node logs, and approval state. |
| `GET` | `/api/approvals/pending` | List unresolved approvals assigned to the authenticated user. |
| `POST` | `/api/approvals/:executionId/:nodeId/respond` | Submit `{ "decision": "approve" }` or `{ "decision": "reject" }`. An accepted approval resumes execution automatically. |

## Tests and production build

Backend tests are standalone Node.js test files. Run them from `backend`:

```powershell
Set-Location .\backend
node executionModel.test.js
node workflowModel.test.js
node workflowGraphService.test.js
node workflowExecutionService.test.js
node workflowApprovalService.test.js
node executionApi.test.js
```

The current backend `npm test` script is a placeholder; use the commands above to run the test suites.

Build the frontend production bundle from `frontend`:

```powershell
Set-Location .\frontend
npm run build
```

To preview the built frontend locally, run `npm run preview` from `frontend`. The backend production start command is `npm start` from `backend`.

## Limitations

Browser end-to-end testing has **not yet been performed**. The production build and backend automated tests have been run, but they do not replace a complete manual browser walkthrough against a configured MongoDB database.

## Code0-assisted development

The following activities and verification outcomes are based on the project's development history:

1. **Workflow execution and approval engine:** Code0 helped implement and review the backend execution and approval services, including workflow snapshot execution and safe approval handling. The developer ran the backend model, graph, execution, approval, and API test suites; the recorded result after the API/resumption work was **126 passing backend tests**.
2. **Execution and approval API:** Code0 helped add the authenticated HTTP controllers and routes for starting/listing executions and handling pending approvals and responses, plus request/error handling. The developer verified the API and backend suites as part of the recorded 126-test passing run.
3. **Authentication, dashboard, and visual editor:** Code0 helped build the React/Vite frontend with registration/login, workflow listing, the five-node editor, and draft/publish flows. The developer ran `npm run build`; the recorded production build succeeded with Vite 6.4.6 and 1,687 modules transformed.
4. **Execution and approval UI integration:** Code0 helped add execution history/details, progress and logs, pending approval actions, and refresh/polling behavior. The developer verified the frontend production build. Browser end-to-end testing was not performed, as noted above.

## Application Screenshots

### Dashboard
![FlowForge Dashboard](docs/screenshots/dashboard.png)

### Execution Waiting for Approval
![Execution Waiting for Approval](docs/screenshots/execution-waiting-approval.png)

### Approval Inbox
![Approval Inbox](docs/screenshots/approvals-inbox.png)

### Completed Workflow Execution
![Completed Workflow Execution](docs/screenshots/execution-completed.png)
