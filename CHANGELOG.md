# API updates — 13 December 2026

- Lead and task summary endpoints aggregate all filtered rows, including datasets larger than 200 records.
- Lead summary supports priority and open-stage filters; task summary supports lead and configured task status filters.
- Date-range filters exclude undated records and use lead follow-up dates when applicable.
- Attendance summary returns counts by status and supports office filtering.
- Attendance regularisations validate employee access, calendar dates, timezone-bearing timestamps and chronological ordering, reject duplicate pending requests, enforce optimistic versions and record decisions.
- Quote comparison export now creates a file from selected comparable quotes; item and vendor references are checked.
- Purchase-order rating input accepts numeric values from 1 to 5.

Validation: 40 tests passed; TypeScript/Prisma build passed. Added regressions for large summary datasets, attendance totals/corrections/access, rating validation and generated quote comparison CSV content. Live MySQL and frontend/provider end-to-end checks remain pending.

## Integration verification update

- Added complete catalog authentication/CSRF checks and live MariaDB integration verification.
- Corrected required action fields, nested/date/boolean inputs, Date serialization, export redaction and account deactivation.
- Added same-origin frontend integration, persistent CSRF state and live form contracts.
- Final results: 505 automated tests; 300 API fixtures; 53 frontend DOM checks; 64 additional live workflow checks passed. See the integrated package test report for limits.
