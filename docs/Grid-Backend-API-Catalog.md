# Grid CRM backend API catalogue — proposed contract

This is a planning deliverable. No backend, MySQL schema, or frontend API integration has been implemented. Names and fields below are proposed API contracts derived from the uploaded HTML and the module review. They are not existing endpoints.

The current CRM layout is preserved. Existing form values map to API fields behind the UI. Additional configuration proposed for Masters is backend scope; an existing screen needs controls wired to an API before a person can manage that value through the UI. No layout redesign is included here.

## Conventions

- Base path is /api/v1. Backend resource names are plural. Existing frontend paths such as /lead/new remain unchanged.
- An asterisk marks a required field on creation or on the specified action. PATCH accepts only editable fields present in the request, with version required to prevent lost updates.
- Fields prefixed Query are URL query parameters. Other fields are JSON body fields unless labelled Multipart or Path. DELETE has no request body.
- IDs are opaque server identifiers. Public codes such as L-0421 are separate generated display codes. Relations use IDs.
- Timestamps are ISO 8601. Store timestamps in UTC and calculate working dates, schedules and effective-date boundaries in the organisation timezone. Date-only values use YYYY-MM-DD.
- Money, rates and measured quantities use decimal strings in JSON and appropriate MySQL DECIMAL columns. Booleans are JSON booleans. IDs and codes are strings. Counts and pagination are integers. Arrays are indicated by [].
- Create returns 201. Reads and actions return 200 unless the result is 204. Long imports, exports, recalculations and document generation return 202 with jobId.
- Responses use {data, meta}. Lists include page, pageSize, total and applied filters. Errors use {error:{code,message,fields,requestId}}.
- Every write obtains actorId, organisationId and timestamps from authenticated server context. Clients cannot supply audit authors, approval actors, completedBy or arbitrary privileged roles.
- Authentication is proposed as secure server sessions using HttpOnly cookies. Mutations require CSRF protection. No public self-registration is proposed.
- All record endpoints enforce module permission and own/team/all scope on the server. Settings and master writes are Admin-only unless a specific capability is delegated.
- The permission catalogue defines allowed system actions. Masters can configure labels, values and supported rules. Editing a system code cannot invent a new algorithm or bypass a state transition.
- Sensitive fields are allowlisted per endpoint and role. Customer documents exclude internal net-off, margins and private team notes. Bank data is separately permissioned and masked by default.
- Monetary and stock writes, approval transitions and automatic follow-up reconciliation run in MySQL transactions. Dispatch and other repeatable operational actions support Idempotency-Key.
- Register static paths such as /leads/summary before dynamic /leads/{id} handlers. Allowlist filter, field, sort and template-variable names. Never interpolate user identifiers as SQL names.
- Foreign-key values must exist and be usable. Referenced master records are deactivated rather than physically removed. Historical transactions retain relevant snapshots.
- Generated IDs, sequence allocation, current stock, score, audit events, recipient delivery state, and completion timestamps are server outputs.
- Master statuses are configurable where supported. Fixed workflow states are protected codes with configurable labels.
- Files are uploaded first. Domain APIs receive authorised file IDs. Binary files live outside MySQL; metadata and references live in MySQL.
- Each listed permission is a proposed server rule, not a claim that the original browser preview securely enforces it.

## Shared field groups

- **Lead** — companyName*, leadTypeId*, sourceId*, gstin, pan, cin, udyam, industryId, plantTypeId, otherPlantType, city, stateId, address, contactName, designation, phone, email, ownerId, siteLatitude, siteLongitude, siteAddress, equipment[], fuelId, otherFuel, dailyConsumption, dailyConsumptionMax, dailyUnitId, monthlyConsumption, monthlyUnitId, customerFuelPrice, operatingHoursPerDay, workingDaysPerMonth, plantMobilityId, consumptionNotes, notes, retailBusinessTypeId, cylinderLines[], thermalEquipment[], currentFuelQuantity, currentFuelUnitId, currentFuelPrice, steamTariff, heatTariff, proposedFuelIds[], biomassTypeId, tenureYears.
- **EquipmentLine** — equipmentTypeId*, otherName, capacity, capacityUnitId, make, specifications.
- **CylinderLine** — brandId*, otherBrandName, cylinderTypeId*, quantityPerMonth*, customerPrice, customerDiscount, ourPrice, ourDiscount.
- **ThermalEquipmentLine** — equipmentTypeId*, otherName, steamKgPerHour, heatKcalPerHour, hoursPerDay*, workingDaysPerMonth*, specifications.
- **Task** — taskTypeId, title*, assigneeIds[]*, priorityId*, dueDate*, leadId, description, attachmentIds[].
- **Vendor** — name*, vendorTypeId*, categoryIds[]*, gstin, pan, udyam, address, city, stateId, contactName, designation, phone, alternatePhone, email, website, establishedYear, brands[], authorisedBrandIds[], deliveryAreas[], paymentTermId, leadTimeDays, creditLimit, minimumOrderQuantity, warrantyTerms, afterSalesTerms, returnTerms, approvalNotes, bankDetails, attachmentIds[].
- **Quote** — itemId*, unitPrice*, currencyId, gstRateId, quantity, unitId, minimumOrderQuantity, leadTimeDays, validFrom, validUntil, paymentTermId, freightAmount, freightIncluded, warrantyTerms, referenceNumber, attachmentIds[], notes.
- **Item** — name*, categoryId*, subcategoryId, description, specifications, unitId*, hsnCode, gstRateId, purchaseCost, sellingPrice, packQuantity, serialTracked, attachmentIds[].
- **InventoryLine** — itemId*, quantity*, unitCost, serialNumbers[].
- **Employee** — fullName*, workEmail*, phone, roleId*, reportingManagerId, departmentId, designationId, officeId*, joiningDate, employmentTypeId, baseLocation, avatarFileId. Creating an employee also accepts employeeCode, canSignIn and password (minimum 8 characters) for optional direct account setup.
- **LeaveRequest** — leaveTypeId*, fromDate*, toDate*, halfDay, halfDaySession, reason*, attachmentIds[].
- **Announcement** — title*, content*, audienceType*, audienceUserIds[], audienceOfficeIds[], audienceRoleIds[], channels[]*, scheduledAt, attachmentIds[], remindUnreadAfterHours.
- **Comment** — entityType*, entityId*, text, parentCommentId, mentionedUserIds[], attachmentIds[], voiceFileId, internal.
- **Reminder** — entityType*, entityId*, recipientIds[]*, channels[]*, message*, scheduleType*, scheduledAt, repeatTime, repeatUntil.
- **Proposal** — leadId, templateId*, companyName*, shortName, address, attention, plantTypeId, equipment[], fuelId, dailyConsumption, monthlyConsumption, consumptionUnitId, operatingHoursPerDay, workingDaysPerMonth, customerFuelPrice, priceBasisId, cylinderCountOverride, vaporiserCountOverride, installationDays, area, boqLines[], discount, paymentTermId, warrantyTermId, contractTermId, notes, logoFileId.
- **BoqLine** — itemId*, vendorQuoteId, quantity*, unitId*, unitPrice, taxRateId, description.
- **PriceBasis** — effectiveFrom*, effectiveUntil, priceMonth*, lpgPricePerKg*, internalNetOffPerKg*, liquidTransportPerUnit, maintenancePercent, standardBoqFunded, fuelPrices[], cylinderPrices[], reason*.
- **FuelPrice** — fuelId*, benchmarkPrice*, adderPerUnit, conversionFactorOverride.
- **CylinderPrice** — cylinderTypeId*, sellingPrice*, marginPerCylinder*.
- **ScoreRule** — leadTypeId*, effectiveFrom*, effectiveUntil, highThreshold*, mediumThreshold*, rules[]*, retailMarginZeroPoint, retailMarginFullPoint, notes.
- **Permission** — moduleCode*, actions[]*, scope*, fieldPermissions.
- **Office** — name*, address*, city, stateId, latitude, longitude, geofenceRadiusMetres, allowOutsideCheckIn, timezone, active.
- **Timing** — employeeId*, startTime*, endTime*, graceMinutes*, workingDays[]*, effectiveFrom*.
- **FileMetadata** — id, originalName, mimeType, sizeBytes, purpose, entityType, entityId, createdAt, createdBy.
- **PageQuery** — page, pageSize, search, sortBy, sortOrder, active.
- **Export** — format*, filters, sortBy, sortOrder.
- **ReportRun** — period*, fromDate, toDate, asOfDate, stateId, ownerId, officeId, leadTypeId, stageId, filters, sortBy, sortOrder.

## Master record fields

Every master uses the nine shared master endpoints. masterType is an allowlisted value from this table, never a raw database table name.

| masterType | Fields |
|---|---|
| lead-types | code*, name*, active, sortOrder |
| lead-sources | code*, name*, active, sortOrder |
| lead-stages | code*, name*, closesLead*, terminalOutcome, allowedNextStageCodes[], active, sortOrder |
| industries | code*, name*, active, sortOrder |
| plant-types | code*, name*, industryId, otherAllowed, active, sortOrder |
| equipment-types | code*, name*, specificationFields, defaultCapacityUnitId, active, sortOrder |
| plant-equipment-mappings | plantTypeId*, equipmentTypeId*, leadTypeId, active, sortOrder |
| fuels | code*, name*, fuelGroupId*, unitId*, density, netCalorificValue, efficiencyPercent, lpgConversionFactor, co2Factor, active, sortOrder |
| fuel-groups | code*, name*, active, sortOrder |
| units | code*, name*, dimension*, baseUnitCode, conversionMultiplier, active, sortOrder |
| cylinder-types | code*, name*, capacityKg*, active, sortOrder |
| brands | code*, name*, active, sortOrder |
| retail-business-types | code*, name*, active, sortOrder |
| biomass-types | code*, name*, active, sortOrder |
| loss-reasons | code*, name*, active, sortOrder |
| visit-outcomes | code*, name*, objectiveResultRequired, active, sortOrder |
| next-step-types | code*, name*, defaultFollowUpDays, active, sortOrder |
| vendor-types | code*, name*, active, sortOrder |
| vendor-categories | code*, name*, active, sortOrder |
| payment-terms | code*, name*, days, text, active, sortOrder |
| document-types | code*, name*, entityType*, requiresExpiry, mandatory, active, sortOrder |
| item-categories | code*, name*, active, sortOrder |
| item-subcategories | code*, name*, categoryId*, active, sortOrder |
| tax-rates | code*, name*, percent*, effectiveFrom*, effectiveUntil, active |
| task-types | code*, name*, active, sortOrder |
| task-statuses | code*, name*, systemStateCode*, completesTask*, active, sortOrder |
| task-priorities | code*, name*, rank*, active, sortOrder |
| departments | code*, name*, active, sortOrder |
| designations | code*, name*, departmentId, active, sortOrder |
| employment-types | code*, name*, active, sortOrder |
| leave-types | code*, name*, paid, balanceTracked, active, sortOrder |
| movement-reasons | code*, name*, allowedMovementTypes[], active, sortOrder |
| warehouse-locations | code*, name*, warehouseId*, active, sortOrder |
| currencies | code*, name*, symbol*, decimalPlaces*, active |
| warranty-terms | code*, name*, text*, active, sortOrder |
| contract-terms | code*, name*, text*, tenureYears, active, sortOrder |

## Authentication and current user

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| POST | /api/v1/auth/login | email*, password* | User + permissions; secure session cookie | Public for login/reset; otherwise signed-in user |
| POST | /api/v1/auth/logout | CSRF token header | Logged out (204) | Public for login/reset; otherwise signed-in user |
| GET | /api/v1/auth/me | — | Current user, permissions, preferences | Public for login/reset; otherwise signed-in user |
| GET | /api/v1/auth/sessions | — | Current user sessions | Public for login/reset; otherwise signed-in user |
| DELETE | /api/v1/auth/sessions/{id} | Path: id | Session revoked (204) | Public for login/reset; otherwise signed-in user |
| POST | /api/v1/auth/password/forgot | email* | Generic accepted response | Public for login/reset; otherwise signed-in user |
| POST | /api/v1/auth/password/reset | resetToken*, newPassword* | Password reset confirmation | Public for login/reset; otherwise signed-in user |
| POST | /api/v1/auth/password/change | currentPassword*, newPassword* | Password change confirmation | Public for login/reset; otherwise signed-in user |

## Masters

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/masters/types | — | Allowed master types, field schemas, permissions | Signed-in user |
| GET | /api/v1/masters/{masterType} | Path: masterType; Query: PageQuery, parentId | Paginated master records | Read permission |
| POST | /api/v1/masters/{masterType} | Path: masterType; Body: fields from master type table | Master record (201) | Admin |
| GET | /api/v1/masters/{masterType}/{id} | Path: masterType, id | Master record | Read permission |
| PATCH | /api/v1/masters/{masterType}/{id} | Path: masterType, id; Body: editable master fields + version* | Updated master record | Admin |
| PATCH | /api/v1/masters/{masterType}/{id}/status | active*, version* | Updated master record | Admin |
| PUT | /api/v1/masters/{masterType}/order | orderedIds[]* | Updated order | Admin |
| GET | /api/v1/masters/{masterType}/{id}/usage | Path: masterType, id | Reference counts by module | Admin |
| GET | /api/v1/masters/{masterType}/{id}/history | Query: page, pageSize | Master change history | Admin |

## Leads

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/leads | Query: PageQuery + module filters | Paginated Lead list | Module permission |
| POST | /api/v1/leads | Body: Lead | Lead (201) | Module permission |
| GET | /api/v1/leads/{id} | Path: id | Lead | Module permission |
| PATCH | /api/v1/leads/{id} | Path: id; Body: editable Lead fields + version* | Lead | Module permission |
| DELETE | /api/v1/leads/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| GET | /api/v1/leads/summary | Query: search, leadTypeId, sourceId, stageId, ownerId, stateId, priorityBand, dueFrom, dueTo, openOnly | Filtered lead KPIs | Module permission |
| GET | /api/v1/leads/check-duplicate | Query: companyName*, excludeLeadId | Match result and permitted existing lead reference | Module permission |
| GET | /api/v1/leads/form-options | Query: leadTypeId, plantTypeId, asOfDate | Active master options, mapped equipment, permitted defaults | Module permission |
| PATCH | /api/v1/leads/{id}/stage | stageId*, reason, version* | Lead + changed follow-up task references | Module permission |
| PATCH | /api/v1/leads/{id}/owner | ownerId (nullable)*, version* | Lead + reassigned task references | Module permission |
| PATCH | /api/v1/leads/{id}/follow-up | followUpDate*, nextStepTypeId, notes, version* | Lead + linked follow-up task | Module permission |
| POST | /api/v1/leads/estimate-preview | Lead + asOfDate | Calculated savings, emissions, consumption; permitted score breakdown | Module permission |
| GET | /api/v1/leads/{id}/estimate | Query: asOfDate | Current/as-of calculated estimate | Module permission |
| GET | /api/v1/leads/{id}/score | Query: asOfDate | Score, priority band, permitted breakdown | Module permission |
| GET | /api/v1/leads/{id}/timeline | Query: page, pageSize, eventType | Lead timeline | Module permission |
| GET | /api/v1/leads/{id}/tasks | Query: page, pageSize, statusId | Linked tasks | Module permission |
| GET | /api/v1/leads/{id}/follow-ups | Query: page, pageSize, status | Follow-up history | Module permission |
| POST | /api/v1/leads/{id}/follow-ups | outcomeId*, nextStepTypeId, notes, followUpDate, attachmentIds[] | Logged follow-up + next task | Module permission |
| POST | /api/v1/leads/{id}/contact-logs | channel*, outcome, notes, contactedAt, durationSeconds | Contact log | Module permission |
| GET | /api/v1/leads/{id}/contact-logs | Query: page, pageSize, channel | Contact history | Module permission |
| POST | /api/v1/leads/export | Export | Export job | Module permission |
| POST | /api/v1/leads/import/preview | fileId*, columnMappings, defaultLeadTypeId | Validation report and previewId | Module permission |
| POST | /api/v1/leads/import/commit | previewId*, duplicateStrategy* | Import job | Module permission |
| GET | /api/v1/leads/import/template | Query: format, leadTypeId | Template download | Module permission |

## Tasks and follow-ups

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/tasks | Query: PageQuery + module filters | Paginated Task list | Module permission |
| POST | /api/v1/tasks | Body: Task | Task (201) | Module permission |
| GET | /api/v1/tasks/{id} | Path: id | Task | Module permission |
| PATCH | /api/v1/tasks/{id} | Path: id; Body: editable Task fields + version* | Task | Module permission |
| DELETE | /api/v1/tasks/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| GET | /api/v1/tasks/summary | Query: assigneeId, priorityId, statusId, leadId, dueFrom, dueTo | Filtered task counts | Module permission |
| GET | /api/v1/tasks/calendar | Query: fromDate*, toDate*, assigneeId | Tasks grouped by due date | Module permission |
| GET | /api/v1/tasks/timeline | Query: fromDate*, toDate*, assigneeId | Timeline task records | Module permission |
| PATCH | /api/v1/tasks/{id}/status | statusId*, note, version* | Task + related lead updates | Module permission |
| PUT | /api/v1/tasks/{id}/assignees | assigneeIds[]*, version* | Task assignments | Module permission |
| PATCH | /api/v1/tasks/{id}/due-date | dueDate*, reason, version* | Task + linked lead follow-up | Module permission |
| POST | /api/v1/tasks/{id}/complete | note, version* | Completed task + next automatic follow-up, if applicable | Module permission |
| POST | /api/v1/tasks/export | Export | Export job | Module permission |
| GET | /api/v1/follow-ups | Query: PageQuery, ownerId, leadId, dueFrom, dueTo, overdueOnly | Cross-lead follow-up listing | Module permission |

## Visits and Field Activity

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| PUT | /api/v1/leads/{id}/site-location | latitude*, longitude*, address, accuracyMetres, version* | Lead site pin | Module permission |
| POST | /api/v1/visits/check-in | leadId*, latitude*, longitude*, accuracyMetres, outsideRadiusReason, objective | Visit with server check-in time and measured distance | Module permission |
| PATCH | /api/v1/visits/{id}/outcome | outcomeId*, objectiveResult*, nextStepTypeId, nextStepText, followUpDate, notes, attachmentIds[], version* | Visit outcome | Module permission |
| POST | /api/v1/visits/{id}/check-out | latitude, longitude, accuracyMetres, locationUnavailableReason, version* | Closed visit + linked lead/task changes | Module permission |
| GET | /api/v1/visits | Query: PageQuery, employeeId, leadId, fromDate, toDate | Visits | Module permission |
| GET | /api/v1/visits/{id} | Path: id | Visit with outcome, attachments and timeline | Module permission |
| POST | /api/v1/field/location-batches | points[]* each timestamp*, latitude*, longitude*, accuracyMetres, speedMetresPerSecond, visitId, deviceId | Accepted/rejected point counts | Module permission |
| GET | /api/v1/field/live | Query: employeeId, officeId, stateId | Latest permitted staff locations and signal ages | Module permission |
| GET | /api/v1/field/routes/{employeeId} | Query: fromDate*, toDate* | Location points, visits, travel and stops | Module permission |
| GET | /api/v1/field/day-report | Query: date*, employeeId, officeId, managerId | Daily field summary | Module permission |
| GET | /api/v1/field/performance | Query: fromDate*, toDate*, employeeId, officeId, managerId | Field performance aggregates | Module permission |
| POST | /api/v1/field/export | Export + date or fromDate/toDate | Export job | Module permission |

## Vendors, quotes and purchase orders

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/vendors | Query: PageQuery + module filters | Paginated Vendor list | Module permission |
| POST | /api/v1/vendors | Body: Vendor | Vendor (201) | Module permission |
| GET | /api/v1/vendors/{id} | Path: id | Vendor | Module permission |
| PATCH | /api/v1/vendors/{id} | Path: id; Body: editable Vendor fields + version* | Vendor | Module permission |
| DELETE | /api/v1/vendors/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| PATCH | /api/v1/vendors/{id}/status | statusId*, reason, version* | Vendor status | Bank endpoints Admin/bank-data permission; others module permission |
| PUT | /api/v1/vendors/{id}/bank-details | accountHolderName*, bankName*, accountNumber*, ifsc*, branch, version* | Masked bank details | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/vendors/{id}/bank-details | Path: id | Masked bank details; full values only with explicit bank-data permission | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/{id}/contacts | name*, designation, phone, email, primary | Contact | Bank endpoints Admin/bank-data permission; others module permission |
| PATCH | /api/v1/vendors/{id}/contacts/{contactId} | Editable contact fields + version* | Contact | Bank endpoints Admin/bank-data permission; others module permission |
| DELETE | /api/v1/vendors/{id}/contacts/{contactId} | Path: id, contactId; Query: version* | Contact soft-deleted | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/{id}/quotes | Quote | Quote | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/vendors/{id}/quotes | Query: PageQuery, itemId, status, validOn | Vendor quotes | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/quotes/{id} | Path: id | Quote | Bank endpoints Admin/bank-data permission; others module permission |
| PATCH | /api/v1/quotes/{id} | Editable Quote fields + version* | Quote | Bank endpoints Admin/bank-data permission; others module permission |
| DELETE | /api/v1/quotes/{id} | Query: version* | Quote trash entry | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/{id}/documents | fileId*, documentTypeId*, issuedOn, expiresOn | Vendor document | Bank endpoints Admin/bank-data permission; others module permission |
| PATCH | /api/v1/vendors/{id}/documents/{documentId} | documentTypeId, issuedOn, expiresOn, version* | Vendor document | Bank endpoints Admin/bank-data permission; others module permission |
| DELETE | /api/v1/vendors/{id}/documents/{documentId} | Query: version* | Document unlinked | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/vendors/{id}/documents | Query: documentTypeId, expired | Vendor document metadata | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/vendors/{id}/performance | Query: fromDate, toDate | Vendor performance from available PO and quote events | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/export | Export | Export job | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/import/preview | fileId*, columnMappings | Validation report and previewId | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/vendors/import/commit | previewId*, duplicateStrategy* | Import job | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/quote-comparisons | itemIds[]*, vendorIds[], quantities, asOfDate | Comparable quote rows and L1 basis | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/quote-comparisons/export | itemIds[]*, vendorIds[], quantities, asOfDate, format* | Export job | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/purchase-orders | vendorId*, leadId, lines[]*, paymentTermId, expectedDeliveryDate, notes | Purchase order + linked delivery task | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/purchase-orders | Query: PageQuery, vendorId, leadId, status | Purchase orders | Bank endpoints Admin/bank-data permission; others module permission |
| GET | /api/v1/purchase-orders/{id} | Path: id | PO header, lines, status and history | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/purchase-orders/{id}/documents | format* | PO document job | Bank endpoints Admin/bank-data permission; others module permission |
| POST | /api/v1/purchase-orders/{id}/ratings | rating*, notes | PO vendor rating | Bank endpoints Admin/bank-data permission; others module permission |

## Items and item approvals

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/items | Query: PageQuery + module filters | Paginated Item list | Module permission |
| POST | /api/v1/items | Body: Item | Item (201) | Module permission |
| GET | /api/v1/items/{id} | Path: id | Item | Module permission |
| PATCH | /api/v1/items/{id} | Path: id; Body: editable Item fields + version* | Item | Module permission |
| DELETE | /api/v1/items/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| GET | /api/v1/items/{id}/quotes | Query: validOn, vendorId | Item quotations | Approval decisions Admin; otherwise module permission |
| GET | /api/v1/items/{id}/stock | Query: warehouseId | Item stock, reservations, available and transit | Approval decisions Admin; otherwise module permission |
| GET | /api/v1/items/{id}/requests | Query: status | New-item request links | Approval decisions Admin; otherwise module permission |
| POST | /api/v1/item-requests | Item + proposedQuote | Item request; approved immediately only when authorised as in source | Approval decisions Admin; otherwise module permission |
| GET | /api/v1/item-requests | Query: PageQuery, status, submittedBy | Permitted item requests | Approval decisions Admin; otherwise module permission |
| GET | /api/v1/item-requests/{id} | Path: id | Request with decision trail | Approval decisions Admin; otherwise module permission |
| POST | /api/v1/item-requests/{id}/approve | edits, notes, version* | Approved item and request | Approval decisions Admin; otherwise module permission |
| POST | /api/v1/item-requests/{id}/reject | reason*, version* | Rejected request | Approval decisions Admin; otherwise module permission |
| POST | /api/v1/items/export | Export | Export job | Approval decisions Admin; otherwise module permission |

## Inventory

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/inventory/summary | Query: warehouseId, categoryId | Stock KPIs | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/stock | Query: PageQuery, warehouseId, itemId, lowStockOnly | On-hand, reserved, available, transit, cost | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/ledger | Query: PageQuery, itemId, warehouseId, movementType, status, fromDate, toDate | Movement ledger | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/movements/{id} | Path: id | Movement, lines, approval and delivery evidence | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/serials | Query: itemId, warehouseId, serialNumber, locationType | Serial locations | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/serials/{serialId}/history | Path: serialId | Serial movement history | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/opening-balances | warehouseId*, lines[]* (InventoryLine), effectiveDate*, reason* | Opening movement | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/receipts | warehouseId*, vendorId*, supplierReference, receivedDate*, lines[]*, attachmentIds[], notes | Goods receipt | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/material-requests | warehouseId*, leadId*, purpose, lines[]*, notes | Issue request | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/transfers | sourceWarehouseId*, destinationWarehouseId*, lines[]*, reason | Transfer | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/adjustments | warehouseId*, lines[]*, reason* | Adjustment | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/returns | issueId*, warehouseId*, lines[]*, reason, attachmentIds[] | Return | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/movements/{id}/approve | note, version* | Approved/posted movement | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/movements/{id}/reject | reason*, version* | Rejected movement | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/movements/{id}/cancel | reason, version* | Cancelled movement | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/movements/{id}/dispatch | vehicleNumber*, driverName*, driverPhone, ewayBillNumber, serialSelections, version* | Dispatched issue + delivery challan | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/movements/{id}/deliver | receiverName*, receiverPhone, photoFileId, signatureFileId, latitude, longitude, version* | Delivered issue + proof of delivery | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/movements/{id}/challan | Path: id | Delivery challan download | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/customer-stock/{leadId} | Query: itemId | Items held by customer | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| PUT | /api/v1/inventory/reorder-levels | warehouseId*, itemId*, minimumQuantity*, version | Reorder setting | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/inventory/reorder-levels | Query: warehouseId, itemId | Reorder settings | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| POST | /api/v1/inventory/export | Export | Export job | Inventory permission; approvals/dispatch follow source Manager/Admin rules |
| GET | /api/v1/warehouses | Query: PageQuery + module filters | Paginated Warehouse list | Admin |
| POST | /api/v1/warehouses | Body: name*, code*, officeId, address, active | Warehouse (201) | Admin |
| GET | /api/v1/warehouses/{id} | Path: id | Warehouse | Admin |
| PATCH | /api/v1/warehouses/{id} | Path: id; Body: editable name*, code*, officeId, address, active fields + version* | Warehouse | Admin |

## People and attendance

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/employees | Query: PageQuery + module filters | Paginated Employee list | People permission |
| POST | /api/v1/employees | Body: Employee | Employee (201) | People permission |
| GET | /api/v1/employees/{id} | Path: id | Employee | People permission |
| PATCH | /api/v1/employees/{id} | Path: id; Body: editable Employee fields + version* | Employee | People permission |
| PATCH | /api/v1/employees/{id}/status | active*, reason, version* | Employee status | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/employees/{id}/profile | Path: id | Profile, permitted contact data and module summaries | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/organisation/chart | Query: rootEmployeeId, officeId | Reporting hierarchy | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/employees/{id}/attendance | Query: fromDate*, toDate* | Attendance events and daily status | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/employees/{id}/leave-balances | Query: asOfDate | Leave balances by type | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/check-in | officeId*, latitude, longitude, accuracyMetres, outsideRadiusReason, locationUnavailableReason | Server-timestamped check-in | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/check-out | latitude, longitude, accuracyMetres, locationUnavailableReason | Server-timestamped check-out | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/attendance | Query: date or fromDate/toDate, officeId, employeeId, status | Permitted attendance listing | Own/team scope; regularisation decisions require approval permission |
| GET | /api/v1/attendance/summary | Query: date*, officeId | Present, late, leave, absent, week-off and holiday counts | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/regularisations | employeeId*, date*, checkInAt, checkOutAt, reason* | Regularisation request | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/regularisations/{id}/approve | note, version* | Approved regularisation | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/regularisations/{id}/reject | reason*, version* | Rejected regularisation | Own/team scope; regularisation decisions require approval permission |
| POST | /api/v1/attendance/export | Export + fromDate*, toDate* | Export job | Own/team scope; regularisation decisions require approval permission |

## Leave and compensatory off

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/leave/requests | Query: PageQuery, employeeId, typeId, status, fromDate, toDate | Leave requests | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests | LeaveRequest | Leave request | Own/team scope; decisions by permitted approver |
| GET | /api/v1/leave/requests/{id} | Path: id | Leave with balance, approval journey and comments | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests/{id}/approve | note, version* | Approved request and affected balance | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests/{id}/reject | reason*, version* | Rejected request | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests/{id}/appeal | reason*, attachmentIds[], version* | Appealed request | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests/{id}/reapprove | note, version* | Re-approved request | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/requests/{id}/keep-rejection | reason, version* | Appeal rejected | Own/team scope; decisions by permitted approver |
| GET | /api/v1/leave/balances | Query: employeeId, year, officeId | Balances | Own/team scope; decisions by permitted approver |
| GET | /api/v1/leave/calendar | Query: fromDate*, toDate*, officeId | Leave/holiday calendar | Own/team scope; decisions by permitted approver |
| GET | /api/v1/leave/monthly-report | Query: year*, month*, officeId | Monthly leave report | Own/team scope; decisions by permitted approver |
| POST | /api/v1/leave/export | Export | Export job | Own/team scope; decisions by permitted approver |
| POST | /api/v1/comp-off/claims | workedDate*, reason*, attendanceId, attachmentIds[] | Comp-off claim | Own/team scope; decisions by permitted approver |
| GET | /api/v1/comp-off/claims | Query: PageQuery, employeeId, status | Comp-off claims | Own/team scope; decisions by permitted approver |
| POST | /api/v1/comp-off/claims/{id}/approve | creditDays*, notes, version* | Approved claim + balance credit | Own/team scope; decisions by permitted approver |
| POST | /api/v1/comp-off/claims/{id}/reject | reason*, version* | Rejected claim | Own/team scope; decisions by permitted approver |
| GET | /api/v1/holidays | Query: PageQuery + module filters | Paginated Holiday list | Admin |
| POST | /api/v1/holidays | Body: date*, name*, officeIds[]*, optional | Holiday (201) | Admin |
| GET | /api/v1/holidays/{id} | Path: id | Holiday | Admin |
| PATCH | /api/v1/holidays/{id} | Path: id; Body: editable date*, name*, officeIds[]*, optional fields + version* | Holiday | Admin |

## Announcements

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/announcements | Query: PageQuery + module filters | Paginated Announcement list | Module permission |
| POST | /api/v1/announcements | Body: Announcement | Announcement (201) | Module permission |
| GET | /api/v1/announcements/{id} | Path: id | Announcement | Module permission |
| PATCH | /api/v1/announcements/{id} | Path: id; Body: editable Announcement fields + version* | Announcement | Module permission |
| DELETE | /api/v1/announcements/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| POST | /api/v1/announcements/{id}/publish | version* | Published announcement + delivery jobs | Admin publishing; audience members can read/acknowledge |
| POST | /api/v1/announcements/{id}/schedule | scheduledAt*, version* | Scheduled announcement | Admin publishing; audience members can read/acknowledge |
| POST | /api/v1/announcements/{id}/cancel-schedule | version* | Draft announcement | Admin publishing; audience members can read/acknowledge |
| POST | /api/v1/announcements/{id}/read | — | Read acknowledgement | Admin publishing; audience members can read/acknowledge |
| GET | /api/v1/announcements/{id}/read-status | Query: PageQuery, read | Recipient read statuses | Admin publishing; audience members can read/acknowledge |
| GET | /api/v1/announcements/{id}/deliveries | Query: channel, status | Channel delivery statuses | Admin publishing; audience members can read/acknowledge |
| POST | /api/v1/announcements/{id}/remind-unread | channels[]*, message | Reminder jobs | Admin publishing; audience members can read/acknowledge |

## Comments, notes, files and reminders

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/comments | Query: PageQuery + module filters | Paginated Comment list | Module permission |
| POST | /api/v1/comments | Body: Comment | Comment (201) | Module permission |
| GET | /api/v1/comments/{id} | Path: id | Comment | Module permission |
| PATCH | /api/v1/comments/{id} | Path: id; Body: editable Comment fields + version* | Comment | Module permission |
| DELETE | /api/v1/comments/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| POST | /api/v1/comments/{id}/reactions | reactionCode* | Reaction state | Parent-record access; private notes limited; webhooks verify provider signature |
| DELETE | /api/v1/comments/{id}/reactions/{reactionCode} | Path: id, reactionCode | Own reaction removed | Parent-record access; private notes limited; webhooks verify provider signature |
| PATCH | /api/v1/comments/{id}/pin | pinned*, version* | Pinned comment state | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/notes | entityType*, entityId*, text*, attachmentIds[], internal | Note | Parent-record access; private notes limited; webhooks verify provider signature |
| PATCH | /api/v1/notes/{id} | text, attachmentIds[], version* | Note | Parent-record access; private notes limited; webhooks verify provider signature |
| DELETE | /api/v1/notes/{id} | Query: version* | Note trash entry | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/notes | Query: entityType*, entityId*, page, pageSize | Permitted notes | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/files | Multipart: file*, purpose*, entityType, entityId | FileMetadata (201) | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/files/{id} | Path: id | FileMetadata | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/files/{id}/download | Path: id | Authorised stream or short-lived download URL | Parent-record access; private notes limited; webhooks verify provider signature |
| DELETE | /api/v1/files/{id} | Path: id | File marked deleted, subject to references | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/reminders | Reminder | Reminder + schedule/delivery job references | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/reminders | Query: PageQuery, entityType, entityId, status, scheduledFrom, scheduledTo | Reminders | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/reminders/{id} | Path: id | Reminder with schedule and delivery history | Parent-record access; private notes limited; webhooks verify provider signature |
| PATCH | /api/v1/reminders/{id} | message, channels[], recipientIds[], scheduledAt, repeatTime, repeatUntil, version* | Updated pending schedule | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/reminders/{id}/cancel | reason, version* | Cancelled future schedule | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/notifications | Query: PageQuery, unreadOnly | Current user notifications | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/notifications/{id}/read | — | Read acknowledgement | Parent-record access; private notes limited; webhooks verify provider signature |
| GET | /api/v1/notification-deliveries/{id} | Path: id | Permitted delivery status | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/webhooks/email | Provider-specific signed payload | Acknowledgement | Parent-record access; private notes limited; webhooks verify provider signature |
| POST | /api/v1/webhooks/whatsapp | Provider-specific signed payload | Acknowledgement | Parent-record access; private notes limited; webhooks verify provider signature |

## Proposals

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/proposals | Query: PageQuery + module filters | Paginated Proposal list | Module permission |
| POST | /api/v1/proposals | Body: Proposal | Proposal (201) | Module permission |
| GET | /api/v1/proposals/{id} | Path: id | Proposal | Module permission |
| PATCH | /api/v1/proposals/{id} | Path: id; Body: editable Proposal fields + version* | Proposal | Module permission |
| DELETE | /api/v1/proposals/{id} | Path: id; Query: version*; no body | Trash entry | Module permission |
| POST | /api/v1/proposals/from-lead/{leadId} | templateId*, asOfDate | Draft prefilled from lead | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposals/calculation-preview | Proposal | Savings, emissions, BOQ, payback and sizing results | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposals/sizing-preview | plantTypeId*, equipment[], plantCapacity, capacityUnitId, fuelId, dailyConsumption, monthlyConsumption, operatingHoursPerDay, workingDaysPerMonth, priceBasisId | Equipment sizing and assumptions | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposals/{id}/recalculate | priceBasisId, asOfDate, version* | Updated draft calculation snapshot | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposals/{id}/versions | changeNote, version* | Immutable saved version | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| GET | /api/v1/proposals/{id}/versions | Path: id | Proposal versions | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| GET | /api/v1/proposals/{id}/versions/{versionId} | Path: id, versionId | Saved inputs, rules and calculation snapshot | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposals/{id}/documents | format*, versionId, documentType | Document job | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| GET | /api/v1/proposal-templates | Query: active, leadTypeId | Templates | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| POST | /api/v1/proposal-templates | name*, leadTypeId, sections[]*, terms, branding | Template | Proposal permission; template writes Admin; internal margin excluded from customer outputs |
| PATCH | /api/v1/proposal-templates/{id} | Editable template fields + version* | Template | Proposal permission; template writes Admin; internal margin excluded from customer outputs |

## Reports, Today, Dashboard and search

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/today | Query: date, officeId | Personal/team launchpad aggregates | Module permission |
| GET | /api/v1/dashboard | Query: fromDate, toDate, officeId, ownerId, stateId, leadTypeId | Permitted dashboard KPIs and chart series | Module permission |
| GET | /api/v1/reports | Query: moduleCode, search | Report definitions | Module permission |
| GET | /api/v1/reports/{reportId}/definition | Path: reportId | Columns, filter definitions, period date and metrics | Module permission |
| POST | /api/v1/reports/{reportId}/run | ReportRun | Rows, totals, KPIs and chart series | Module permission |
| POST | /api/v1/reports/{reportId}/drill-down | ReportRun + criterion* | Underlying permitted rows | Module permission |
| POST | /api/v1/reports/{reportId}/export | ReportRun + format* | Export job | Module permission |
| GET | /api/v1/search | Query: q*, moduleCodes[], page, pageSize | Permitted results grouped by module | Module permission |
| GET | /api/v1/jobs/{jobId} | Path: jobId | Job status, progress, error report or authorised resultFileId | Module permission |

## Priority, pricing and follow-up rules

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/price-bases | Query: PageQuery, fromDate, toDate | Price history | Read by field permission; writes Admin; internal net-off/margins Admin only |
| POST | /api/v1/price-bases | PriceBasis | Versioned price basis | Read by field permission; writes Admin; internal net-off/margins Admin only |
| GET | /api/v1/price-bases/{id} | Path: id | Price record and permitted private fields | Read by field permission; writes Admin; internal net-off/margins Admin only |
| PATCH | /api/v1/price-bases/{id} | PriceBasis editable fields + version* | Amended record with audit history | Read by field permission; writes Admin; internal net-off/margins Admin only |
| GET | /api/v1/price-bases/effective | Query: asOfDate* | Price record effective on date | Read by field permission; writes Admin; internal net-off/margins Admin only |
| POST | /api/v1/price-bases/{id}/recalculate | leadIds[], scope | Recalculation job | Read by field permission; writes Admin; internal net-off/margins Admin only |
| GET | /api/v1/priority-rules | Query: leadTypeId, asOfDate | Effective score rules | Read by field permission; writes Admin; internal net-off/margins Admin only |
| POST | /api/v1/priority-rules | ScoreRule | Versioned score rules | Read by field permission; writes Admin; internal net-off/margins Admin only |
| PATCH | /api/v1/priority-rules/{id} | Editable ScoreRule + version* | Rule version/update history | Read by field permission; writes Admin; internal net-off/margins Admin only |
| GET | /api/v1/follow-up-rules | Query: stageId, asOfDate | Cadence rules | Read by field permission; writes Admin; internal net-off/margins Admin only |
| PUT | /api/v1/follow-up-rules/{stageId} | intervalDays*, effectiveFrom*, unassignedFallbackRoleId, version | Stage cadence | Read by field permission; writes Admin; internal net-off/margins Admin only |
| POST | /api/v1/priority-rules/recalculate | leadTypeId, leadIds[], asOfDate | Recalculation job | Read by field permission; writes Admin; internal net-off/margins Admin only |

## Roles, offices, timing and organisation settings

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/roles | Query: PageQuery + module filters | Paginated Role list | Admin |
| GET | /api/v1/users | Query: PageQuery + module filters | Paginated employee account access list with linked user, role and status | Admin |
| POST | /api/v1/roles | Body: name*, description, baseRoleId | Role (201) | Admin |
| GET | /api/v1/roles/{id} | Path: id | Role | Admin |
| PATCH | /api/v1/roles/{id} | Path: id; Body: editable name*, description, baseRoleId fields + version* | Role | Admin |
| GET | /api/v1/offices | Query: PageQuery + module filters | Paginated Office list | Admin |
| POST | /api/v1/offices | Body: Office | Office (201) | Admin |
| GET | /api/v1/offices/{id} | Path: id | Office | Admin |
| PATCH | /api/v1/offices/{id} | Path: id; Body: editable Office fields + version* | Office | Admin |
| DELETE | /api/v1/offices/{id} | Path: id; Query: version* | Soft-deleted Office; assigned employees must be moved first | Admin |
| GET | /api/v1/permissions/catalog | — | Module/action/scope definitions | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/roles/{id}/permissions | Path: id | Permission matrix | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/roles/{id}/permissions | permissions[]* (Permission), version* | Updated permission matrix | Admin; timing reads and office lookup scoped as required |
| PATCH | /api/v1/employees/{id}/access | roleId*, reportingManagerId, active, version* | User access settings | Admin; timing reads and office lookup scoped as required |
| POST | /api/v1/employees/{id}/invite | — | Invitation delivery job | Admin; timing reads and office lookup scoped as required |
| POST | /api/v1/employees/{id}/revoke-sessions | reason | Revoked session count | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/reporting-timings | Query: employeeId, officeId, effectiveOn | Employee timing rules | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/reporting-timings/{employeeId} | Timing except employeeId from path | Effective timing version | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/organisation | — | Organisation settings | Admin; timing reads and office lookup scoped as required |
| PATCH | /api/v1/settings/organisation | name, legalName, website, address, timezone, currencyId, dateFormat, timeFormat, logoFileId, version* | Updated organisation | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/leave-policy | Query: leaveTypeId, effectiveOn | Leave policies | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/settings/leave-policy/{leaveTypeId} | annualEntitlement*, accrualMethod*, carryForwardLimit, allowHalfDay, noticeDays, maxConsecutiveDays, approvalRoleId, escalationDays, appealEnabled, appealDays, maxAppeals, effectiveFrom*, version | Leave policy version | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/notifications | — | Notification events, channels and quiet-hour settings | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/settings/notifications | events[]*, quietHoursEnabled, quietFrom, quietUntil, urgentBypass, digestEnabled, digestTime, version* | Updated notification settings | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/channels | — | Channel settings and credential-configured flags; no secrets | Admin; timing reads and office lookup scoped as required |
| PATCH | /api/v1/settings/channels | senderName, fromEmail, replyToEmail, footer, whatsappEnabled, whatsappBusinessId, sendingWindow, language, templateMappings, version* | Non-secret settings | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/settings/channels/{channel}/credentials | provider*, credentialValues* | Credential configured acknowledgement; never echoes secret | Admin; timing reads and office lookup scoped as required |
| POST | /api/v1/settings/channels/{channel}/test | recipient*, templateCode, testVariables | Delivery test job | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/field-policy | — | Customer geofence, signal-gap, stop thresholds and phone location interval | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/settings/field-policy | siteRadiusMetres, unplannedStopMinutes, stopNotificationMinutes, missingSignalMinutes, locationRetentionDays, locationIntervalMinutes, version* | Updated field policy | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/numbering | — | Document numbering rules | Admin; timing reads and office lookup scoped as required |
| PUT | /api/v1/settings/numbering/{documentType} | prefix*, padding*, nextSequence, version* | Updated numbering rule | Admin; timing reads and office lookup scoped as required |
| GET | /api/v1/settings/history | Query: page, pageSize, section, fromDate, toDate | Configuration change history | Admin; timing reads and office lookup scoped as required |

## Notification and document templates

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/notification-templates | Query: PageQuery + module filters | Paginated Notification template list | Admin |
| POST | /api/v1/notification-templates | Body: code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active | Notification template (201) | Admin |
| GET | /api/v1/notification-templates/{id} | Path: id | Notification template | Admin |
| PATCH | /api/v1/notification-templates/{id} | Path: id; Body: editable code*, name*, channel*, subject, content*, variableDefinitions, providerTemplateId, language, active fields + version* | Notification template | Admin |
| GET | /api/v1/document-templates | Query: PageQuery + module filters | Paginated Document template list | Admin |
| POST | /api/v1/document-templates | Body: code*, name*, documentType*, sections[]*, branding, header, footer, active | Document template (201) | Admin |
| GET | /api/v1/document-templates/{id} | Path: id | Document template | Admin |
| PATCH | /api/v1/document-templates/{id} | Path: id; Body: editable code*, name*, documentType*, sections[]*, branding, header, footer, active fields + version* | Document template | Admin |

## Audit and Trash

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/activity | Query: PageQuery, actorId, moduleCode, actionCode, entityType, entityId, fromDate, toDate | Audit events | Admin or explicitly authorised audit/trash scope |
| GET | /api/v1/activity/{id} | Path: id | Audit event and redacted changes | Admin or explicitly authorised audit/trash scope |
| GET | /api/v1/activity/person/{employeeId} | Query: fromDate*, toDate* | Person activity history | Admin or explicitly authorised audit/trash scope |
| POST | /api/v1/activity/export | Export | Export job | Admin or explicitly authorised audit/trash scope |
| GET | /api/v1/trash | Query: PageQuery, entityType, deletedBy, deletedFrom, deletedTo | Trash entries and remaining retention | Admin or explicitly authorised audit/trash scope |
| GET | /api/v1/trash/{id} | Path: id | Deletion metadata and restorable related records | Admin or explicitly authorised audit/trash scope |
| POST | /api/v1/trash/{id}/restore | version* | Restored record and related-record results | Admin or explicitly authorised audit/trash scope |
| DELETE | /api/v1/trash/{id}/permanent | Query: version* | Permanent deletion job or confirmation | Admin or explicitly authorised audit/trash scope |

## Service health

| Method | Endpoint | Request fields | Response | Access |
|---|---|---|---|---|
| GET | /api/v1/health/live | — | Liveness status | No sensitive details |
| GET | /api/v1/health/ready | — | Readiness status | Restricted operational access |

## Business rules that cross APIs

1. A lead has one of Industrial, Retail Business, or SAAS/TEaaS types. Type-specific fields are validated conditionally. Company name is checked case-insensitively for duplicates. The industrial create handler requires a phone or email. The current v12 form also requires a source. GSTIN validation must follow the agreed original validator.
2. EquipmentLine is used for industrial equipment. CylinderLine is used for retail. ThermalEquipmentLine is used for TEaaS equipment. Not every lead requires all three arrays.
3. Stage changes recalculate follow-up dates from stage cadence. Won/Lost clear the next follow-up and close outstanding automatic follow-up tasks. Owner changes reassign those tasks. Completing an open lead's automatic follow-up advances its date and creates the next task exactly once.
4. A task needs a title of at least four characters, one or more assignees and a due date. New manually created tasks use today or a future date in the source. Editing existing tasks may retain a past due date. Any assignee can complete a shared task.
5. Lead and task changes generate timeline and audit events in the same transaction. UI clients do not independently write duplicates.
6. Source retail score maps monthly margin from 10,000 to 500,000 to a clamped 0–100 score. Source bands are High >=70, Medium >=45, Low below45. These become versioned configuration. Retail deal value is monthly cylinder quantity times unit selling price times12.
7. TEaaS aggregates equipment heat loads and operating times. Boiler heat uses the source factor of600 kcal per kg steam. Steam and non-steam tariffs produce the monthly bill. Customer cost minus bill produces savings. The heat-load, saving, fuel, contact and stage parts produce the score.
8. Industrial calculations, proposal sizing and BOQ formulas must be ported from the actual functions, with fixture tests against original results. This catalogue does not redefine the technical sizing assumptions.
9. Effective pricing follows the source's precedence: covering record with the latest effective start wins, ties use the later revision. A gap falls back to the latest earlier record. No earlier record requires an explicit no-price result rather than fabricated zeros. Saved proposals retain the applied record and calculation snapshot.
10. Inventory availability equals on-hand minus approved reservations. Approved issues reserve stock. Dispatch reduces stock and moves goods into transit. Delivery records customer-held quantities. Posted receipts, transfers, adjustments and returns affect the ledger according to their type.
11. Stock approval and dispatch revalidate availability inside the write transaction. Tracked items require the correct count of serials and valid source locations. Returns refer to a delivered issue and cannot exceed unreturned delivered quantities. Approval and mutation state transitions reject repeats and invalid states.
12. Delivery requires receiver name and photo or signature evidence. Dispatch validates vehicle and driver details and the source's configured e-way-bill field rule. This is preservation of a demo business rule, not independent legal verification of its threshold.
13. Attendance distinguishes present, late, leave, absent, holiday, week-off and future dates. Leave, office holidays, work schedules and approved regularisations feed the calculation. Real events replace generated historic attendance.
14. Leave rejection requires a reason. A rejected request permits one appeal within seven days in the current source. Re-approval follows an appeal. Comp-off requires an approved qualifying worked day. Entitlement and expiry rules come from versioned policies.
15. Admin-created item requests are immediately approved in the source. Non-admin requests need an Admin decision. Approval can include recorded field edits. Rejection records its reason. Only approved records become generally usable items.
16. Reminder status Sent is assigned only after provider acceptance or actual in-app insertion. App/email/WhatsApp delivery histories are separate from schedule status. Daily reminders need durable jobs, retry control, a timezone, a stop condition and quiet-hour handling.
17. Announcement publish creates audience recipients and delivery jobs. Read acknowledgements belong to the signed-in recipient. Unread reminders target actual unread recipients.
18. Comments and notes inherit parent record access. Internal notes never appear in customer documents. Mentions notify only permitted recipients. Voice notes and attachments use authorised file references.
19. Trash uses a30-day retention policy from the source. Restoring a lead restores eligible related tasks without reviving already-purged records. Purging a referenced master is not exposed through generic master CRUD.
20. Audit history is written by server actions. There is no client API to overwrite or invent audit events. Secret values and sensitive bank details are redacted.
21. Reports, dashboard and exports share calculation services and filters. Filtering a chart and exporting it must use the same record scope and as-of price rules.

## Nested object details and conditionally required fields

- equipment[] contains EquipmentLine. cylinderLines[] contains CylinderLine. thermalEquipment[] contains ThermalEquipmentLine. boqLines[] and PO lines[] contain BoqLine.
- Inventory lines[] contains InventoryLine. Serial numbers are required when the item is serial tracked. Adjustments may be signed quantities. Other positive-quantity actions reject zero and negative values.
- PriceBasis fuelPrices[] contains FuelPrice and cylinderPrices[] contains CylinderPrice.
- ScoreRule rules[] contains factorCode*, maximumPoints*, conditionType*, bands[] or a supported mapping, and parameters. A band contains comparison*, threshold*, points*. The server validates allowed operators and supported factor codes; it does not execute arbitrary expressions.
- Permission fieldPermissions maps known field codes to allowed read/write visibility. actions[] uses the fixed permission catalogue. scope is own, team or all.
- LeaveRequest employeeId is inferred for self-service. Acting for another employee, if supported by the existing People flow, requires an explicit delegated employeeId and permission.
- BankDetails contains accountHolderName, bankName, accountNumber, ifsc and branch. Bank details are not included in ordinary vendor list responses.
- Comment text or at least one attachment/voice file is required. EntityType and entityId are supplied as comment-list filters on GET /comments. Edits cannot change comment author, parent record, creation time or private visibility without permission.
- Reminder scheduleType is now, once or daily. once requires scheduledAt. daily requires repeatTime and a defined repeatUntil or supported entity stop condition. At least one recipient and one permitted channel are required.
- Announcement audienceType selects all, offices, roles or selected users and determines the required audience arrays. Scheduled publishing requires a future timestamp. Create can save a draft; publishing validates final content and audience.
- A visit requires a site pin for radius evaluation or an explicitly supported exception. Outside-radius check-in requires a reason. Checkout can occur elsewhere and records the available location. Outcome, objective result and next-step/follow-up requirements follow the selected source workflow.
- Files accept only supported purposes, size and type limits. Limits must be configured rather than invented from this catalogue.
- PATCH proposal/lead/item/vendor schemas do not permit clients to override calculated or privileged fields. Historical finalized proposal versions are immutable.
- Required fields marked in the master table apply on create. A PATCH does not require every create field.
- Common resource outputs include id, displayCode where applicable, createdAt, createdBy, updatedAt and version. Domain outputs add approvedBy, approvedAt, status history and calculation versions only when relevant.
- Role, employee, office and warehouse deactivation uses status updates. There is no generic delete for these identity/configuration records in this draft.
- Holidays can be deactivated or amended with history. Financial and operational records retain the rules applied when posted.

## Differences and decisions to resolve before implementing affected rules

- The source describes some settings as editable without wiring all calculation parameters to those settings. Those links must be implemented and tested.
- The contact-scoring label refers to mobile on file, while one actual TEaaS function awards that component for contact name. Preserve and document the actual function for parity fixtures; resolve which rule production should enforce.
- Field activity descriptions include a10-minute unplanned-stop rule while notification settings mention20 minutes. Configure separate detection and notification thresholds if intentional; otherwise reconcile.
- Some vendor details and editing use a single sample vendor, and several PO actions operate on temporary UI data. Full record CRUD, historical snapshots and stable identifiers require additional backend implementation.
- Different views can show distinct actor roles and totals. The backend uses the authenticated user's permissions and one canonical dataset; it does not retain preview-role switching in production.
- Report definitions include bundled rows. Each report needs an audited query/metric mapping before it can be called fully migrated.
- There are multiple validation and form handlers in the original. Endpoint validation must reflect the effective handler, with differences listed in migration tests.
- Generated attendance/routes, demo device positions, hardcoded dates and fake recipient delivery states are fixtures, not production evidence.
- The exact email and WhatsApp provider, credentials, file storage destination, MySQL connection and deployment environment are not supplied. Provider adapters and configuration can be built; real sending and live deployment cannot be verified until configured.
- Phone dial links, mail composition and user consent to capture location remain browser/device responsibilities. The backend stores authorised events and receives coordinates; it cannot itself capture a device location.
- No public signup, payment processing, payroll, banking transactions or accounting ledger has been inferred from the mockup.

## Proposed backend delivery layout

backend/
  src/
    app.ts
    server.ts
    config/
    middleware/
    modules/
      auth/ masters/ leads/ tasks/ visits/ vendors/ quotes/
      purchase-orders/ items/ inventory/ employees/ attendance/
      leave/ announcements/ comments/ files/ reminders/
      proposals/ reports/ settings/ audit/ trash/
    services/
      calculations/ permissions/ notifications/ documents/
    jobs/
    database/
      migrations/ seeds/
  tests/
    calculations/ integration/ permissions/ workflows/
  docs/
    api/ business-rules/
  .env.example
  package.json
  README.md

This is an outline for the later implementation. No backend source code is created by this catalogue. No new CRM layout or unrelated feature is proposed.

## Catalogue totals

299 endpoint definitions and 36 master types. Each endpoint definition is a unique method/path pair. The shared master endpoints apply to every allowlisted master type.

## Implementation addition

POST /api/v1/jobs/{jobId}/retry accepts version* and reason. Admin can retry a blocked/failed job after correcting provider configuration. This adds one operational endpoint to the original 299-operation proposal.
