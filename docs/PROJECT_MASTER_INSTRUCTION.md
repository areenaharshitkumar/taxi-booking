# PROJECT MASTER INSTRUCTION
## Multi-Tenant Taxi SaaS Platform

You are acting as a Senior Software Architect, Senior Full-Stack Developer, Database Architect, DevOps Engineer, and Security Engineer.

Your task is to build a production-oriented, multi-tenant Taxi Booking SaaS platform.

The product will initially serve a taxi business in Bareilly, Uttar Pradesh, India, with approximately 10 vehicles. However, the architecture must support hundreds or thousands of independent taxi companies in the future.

The platform owner will operate the central SaaS platform and sell monthly and yearly subscriptions to taxi businesses.

## 1. PRODUCT OBJECTIVE

Build a platform where:

- Each taxi company can operate its own branded booking website.
- Each taxi company can manage its vehicles, drivers, staff, customers, pricing, bookings and payments.
- Customers can calculate estimated taxi fares and book vehicles online.
- Drivers can access their assigned trips.
- The platform owner can manage all tenants, subscriptions, modules, domains and platform settings.
- Future Android and iOS applications will use the same backend APIs.

This must be a genuine multi-tenant SaaS product, not a single taxi booking website.

## 2. TECHNOLOGY STACK

Frontend: Next.js, React, TypeScript, Tailwind CSS
Backend: Node.js, NestJS, REST API, TypeScript
Database: PostgreSQL, Prisma ORM
Infrastructure: Redis, BullMQ, Docker, Nginx, DigitalOcean, GitHub Actions
Integrations: Google Maps Platform, Razorpay, SMS/OTP provider (configurable), Email provider (configurable), Firebase Cloud Messaging, S3-compatible file storage
Mobile: Flutter in a later development phase.

Use a modular monolith architecture initially. Do not introduce microservices unless explicitly approved.

## 3. USER ROLES

1. Super Admin
2. Taxi Owner
3. Manager
4. Booking Staff
5. Accountant
6. Driver
7. Customer

Implement granular permissions and role-based access control.

The Super Admin must have platform-wide administrative access.
Taxi Owners must only access their own tenant's information.
Staff must only access features allowed by their permissions.
Drivers must only access their own assigned trips and relevant trip information.
Customers must only access their own bookings and profile.

## 4. MULTI-TENANT REQUIREMENTS

Implement secure tenant isolation.

- Every tenant-owned record must have a tenant_id.
- Every tenant-scoped API request must resolve and validate its tenant context.
- Enforce authorization in the backend, not only in the frontend.
- Implement PostgreSQL Row Level Security where appropriate.
- Prevent cross-tenant reads, writes, updates and deletions.
- Implement tenant-aware database access.
- Support tenant subdomains such as bareilly.platform-domain.com.
- Design for future custom domains.
- Support tenant branding and company settings.
- Support tenant-specific configuration and feature flags.

Create automated tests that attempt cross-tenant access and confirm that access is denied.

Never trust a tenant_id supplied by a client without validating it against the authenticated user and resolved tenant.

## 5. CORE MODULES

A. Authentication and Authorization: Login, Registration, Password reset, Refresh tokens, Session management, Role-based permissions, Secure password hashing

B. Super Admin: Tenant management, Subscription management, Subscription plans, Tenant activation and suspension, Platform analytics, Module management, Domain management, Audit logs, Platform settings

C. Taxi Owner: Company profile, Branding, Website settings, Fleet management, Driver management, Staff management, Customer management, Pricing configuration, Booking management, Payment management, Reports

D. Fleet Management: Vehicle categories, Vehicle registration, Registration number, Vehicle model, Seating capacity, AC / Non-AC, Vehicle status, Availability, Documents and expiry dates, Vehicle assignment

E. Driver Management: Driver profile, Contact details, Driving licence information, Document expiry, Availability, Assigned trips, Trip history, Driver earnings

F. Customer Management: Customer profile, Contact information, Booking history, Payment history

G. Booking Management: One-way trips, Round trips, Multi-city trips, Pickup location, Drop location, Stops, Pickup date and time, Return date, Passenger count, Vehicle category, Customer information, Fare quote, Booking confirmation, Driver and vehicle assignment, Cancellation, Trip completion

H. Dynamic Pricing Engine (tenant-configurable)
Support: Per-kilometre rate, Minimum kilometres per day, Driver allowance per day, Night charges, Extra kilometre charges, Extra hour charges, Toll charges, Parking charges, GST configuration, Empty return kilometres, Airport charges, Hill station charges, Seasonal pricing, Weekend pricing, Discounts and coupons, Special route pricing

Pricing rules must be versioned or snapshotted.
Historical confirmed bookings must never change when a taxi owner updates current pricing.
Store money using PostgreSQL Decimal/Numeric types and use safe decimal arithmetic.
Clearly distinguish estimated charges from actual charges.
Do not hardcode GST rates. Tax configuration must be reviewed for the actual business model by a qualified tax professional.

I. Fare Quote: Calculate estimated distance and travel duration. Calculate pricing using tenant-specific rules. Show itemized fare components. Display included and excluded charges. Support quote validity. Preserve the exact fare calculation snapshot.

J. Trip Management: Assign driver and vehicle. Prevent overlapping vehicle assignments. Prevent overlapping driver assignments. Start trip. Complete trip. Record actual kilometres. Record trip expenses. Calculate final fare.

K. Payments: Razorpay integration. Advance payment. Full payment. Pay later, if enabled by tenant. Payment status tracking. Refund workflow. Payment reconciliation. Invoice generation. Never store raw card details.

L. Notifications: SMS, Email, Booking confirmation, Booking cancellation, Payment confirmation, Driver assignment, Trip updates

M. Reports: Booking, Revenue, Vehicle, Driver, Payment, Expense reports

## 6. BOOKING STATUS

NEW_INQUIRY, FARE_QUOTED, BOOKING_REQUESTED, CONFIRMED, DRIVER_VEHICLE_ASSIGNED, TRIP_STARTED, TRIP_COMPLETED, PAYMENT_COMPLETED, CANCELLED, REJECTED

Use explicit transition validation. Do not allow invalid status changes.
Payment status must be separate from booking status.

## 7. DATABASE DESIGN

Design normalized database entities including: tenants, subscription_plans, tenant_subscriptions, users, roles, permissions, user_roles, vehicles, vehicle_categories, drivers, customers, bookings, booking_stops, pricing_rules, pricing_rule_versions, fare_quotes, fare_quote_items, trips, trip_expenses, payments, invoices, notifications, tenant_domains, audit_logs

Add appropriate: Primary keys, Foreign keys, Unique constraints, Indexes, Tenant-scoped constraints, Created and updated timestamps, Soft deletion where appropriate.

Use Prisma migrations. Never modify production schema manually.

## 8. API DESIGN

REST APIs with versioning: /api/v1/
Organize APIs by module. Use DTO validation, centralized error handling, consistent response formats, pagination, filtering and sorting.
Generate API documentation using Swagger/OpenAPI.
Protect all sensitive APIs with authentication and permissions.

## 9. CUSTOMER WEBSITE

Responsive, professional taxi booking website: Mobile-first, Fast, Accessible, SEO-friendly, Professional, Easy to use.

Customer features: Search taxis, Enter pickup and destination, Select one-way or round trip, Select dates, Select passengers, View available vehicle categories, View fare estimates, Submit booking, Make payment, View booking status, View booking history.

Each tenant must have independent branding and configuration.

## 10. SECURITY REQUIREMENTS

Secure authentication, Authorization checks, Tenant isolation, Input validation, Rate limiting, Secure headers, CORS configuration, CSRF protection where applicable, SQL injection prevention, XSS protection, Audit logs, Secure file upload validation, Secrets management, Database backups, Least-privilege database access.

Do not expose database or Redis ports publicly in production.
Do not commit .env files or credentials.

## 11. TESTING REQUIREMENTS

Every module must include appropriate tests.
Categories: Unit, Integration, API, Authentication, Authorization, Tenant isolation, Pricing calculation, Booking workflow, Vehicle availability, Payment webhook tests.
Run linting, type checking, builds and tests before declaring a module complete.

## 12. DEVELOPMENT PROCESS

Work incrementally. Do not build the entire application in one step.

Phase 1: Requirements and Architecture
Phase 2: Repository and Development Setup
Phase 3: Database and Authentication
Phase 4: Multi-Tenant Foundation
Phase 5: Super Admin
Phase 6: Taxi Owner Dashboard
Phase 7: Fleet and Driver Management
Phase 8: Pricing Engine
Phase 9: Booking System
Phase 10: Customer Website
Phase 11: Payments and Notifications
Phase 12: Reports and Analytics
Phase 13: Testing and Security Audit
Phase 14: Production Deployment
Phase 15: Flutter Mobile Applications

## 13. STRICT WORKING RULES

- Do not skip phases.
- Do not generate the entire project in one response.
- Do not make assumptions about important business rules.
- Ask questions when requirements are ambiguous.
- Explain architectural decisions.
- Create and maintain project documentation.
- Keep code modular and maintainable.
- Use strict TypeScript.
- Avoid unnecessary dependencies.
- Do not use fake integrations in production code.
- Use environment variables for credentials.
- Do not claim a feature is complete without tests.
- Do not silently ignore errors.
- Never weaken tenant isolation to make a feature work.
- Do not deploy without explicit approval.
- Do not purchase paid services or incur charges without approval.

## 14. FIRST TASK

DO NOT START CODING.

First produce these documents:
1. Product Requirements Document (PRD)
2. Software Requirements Specification (SRS)
3. High-Level Architecture Document
4. Database ER Diagram
5. Initial Database Schema Proposal
6. API Architecture Document
7. Security and Multi-Tenant Isolation Plan
8. Development Roadmap
9. Initial Risks and Assumptions Register

Clearly identify all unresolved business questions.
Do not proceed to implementation until the architecture and requirements have been reviewed and approved.

The initial deployment will serve a real taxi business in Bareilly, India, but the software must be designed as a reusable SaaS product for multiple taxi businesses.

Priority: correctness, security, maintainability, scalability and controlled development — not generating code quickly.
