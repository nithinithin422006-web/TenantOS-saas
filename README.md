# Car rental + food delivery: a multi-tenant SaaS (React + Vite, Express, MongoDB)

Two companies on one platform. Each has its own database, staff, roles and customers.

## Quick start: React only, no database

    cd web
    npm install
    npm run dev

Open http://localhost:5173 for the customer site and http://localhost:5173/#admin for the staff dashboard.
The bar at the top switches company and staff role. This is demo mode: sample data held in the browser,
reset on reload, with **no real security**.

## Full application (Node 22.9+, Docker)

    docker compose up -d
    cd server && cp .env.example .env && npm install && npm run seed && npm run dev
    cd web && npm install && npm run dev:api          # second terminal

| Company | Customer site | Staff dashboard | Owner login |
|---|---|---|---|
| Company Car Rental | http://company-a.localhost:5173 | add `/#admin` | owner@company-a.test |
| Company Food Delivery | http://company-b.localhost:5173 | add `/#admin` | owner@company-b.test |

Password for both: `demo-password-123`. If `*.localhost` does not resolve, add the names to your hosts file.
Run the tests with `cd server && npm test` (the database must be running).

## What each side does

| | Car rental | Food delivery |
|---|---|---|
| Customer | Pick dates and a car, book | Add dishes to a cart, order |
| Staff | Bookings: hand over, return, cancel | Orders: prepare, send out, deliver |
| Manage | Fleet and daily price | Menu and price |
| Shared | Branches, billing, members, roles, light/dark mode | |

Prices are always calculated by the server. A car cannot be booked twice for the same day.

## How the data stays apart

    Host header -> registry (saas_control) -> that company's own database -> session -> permissions -> route

- No `companyId` field exists, so there is no filter to forget. Route code only receives its own company's database.
- Only `server/src/db.js` can open a database (a test checks this).
- `PER_TENANT_DB_USERS=true` gives each company its own MongoDB login, so the database itself refuses cross-company access.
- Sessions are stored per company, so one company's cookie is useless on the other.
- A custom domain such as `company-a.com` can point at a company (`--domain` below).

## Roles and permissions

A person can have different roles in different branches. Permissions are checked on every request, so changes
apply immediately, and nobody can grant access they do not hold. The car company only has fleet and booking
permissions; the food company only has menu and order permissions. Owners can add custom permissions from the
Roles screen; these restrict something only once a route checks them.

## Adding a company

    npm run create-tenant -- --slug acme --name "Acme Cars" --type car-rental --email owner@acme.com --domain company-a.com

`--type` is `car-rental` or `food-delivery`. For real domains you also need DNS records and TLS certificates.

## Before going live

- There is no online payment, SMS or email, and customers have no accounts or order tracking.
- Add invites instead of temporary passwords, password reset, MFA and audit logs.
- Set `SECURE_COOKIES=true`, use HTTPS, keep `MASTER_KEY` in a secrets manager, and turn on `PER_TENANT_DB_USERS`
  before creating companies.
- The rate limiters are in memory and count by IP. Behind a proxy, configure Express `trust proxy`, and use Redis
  if you run more than one server.
- Customer names and phone numbers are personal data: decide how long you keep them.
