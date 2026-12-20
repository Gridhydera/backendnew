CREATE TABLE `TrackingSession` (
  `id` VARCHAR(36) NOT NULL,
  `organizationId` VARCHAR(36) NOT NULL,
  `employeeId` VARCHAR(36) NOT NULL,
  `deviceId` VARCHAR(191) NULL,
  `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `endedAt` DATETIME(3) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'active',
  INDEX `TrackingSession_organizationId_employeeId_status_idx` (`organizationId`, `employeeId`, `status`),
  INDEX `TrackingSession_organizationId_startedAt_idx` (`organizationId`, `startedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `TrackingSession_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `TrackingLocation` (
  `id` VARCHAR(36) NOT NULL,
  `organizationId` VARCHAR(36) NOT NULL,
  `sessionId` VARCHAR(36) NOT NULL,
  `capturedAt` DATETIME(3) NOT NULL,
  `latitude` DECIMAL(10,7) NOT NULL,
  `longitude` DECIMAL(10,7) NOT NULL,
  `accuracyMetres` DOUBLE NULL,
  `speedMetresPerSecond` DOUBLE NULL,
  `headingDegrees` DOUBLE NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `TrackingLocation_sessionId_capturedAt_key` (`sessionId`, `capturedAt`),
  INDEX `TrackingLocation_organizationId_capturedAt_idx` (`organizationId`, `capturedAt`),
  INDEX `TrackingLocation_sessionId_capturedAt_idx` (`sessionId`, `capturedAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `TrackingLocation_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `TrackingLocation_sessionId_fkey` FOREIGN KEY (`sessionId`) REFERENCES `TrackingSession` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
