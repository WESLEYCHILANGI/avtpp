-- ============================================================
-- AVTPP Database Schema
-- Automated Vehicle Toll Payment and Request Platform
-- Based on ERD (Figure 5.2) and Table 5.1
--
-- NOTE: Tables are created inside whichever database the app connects to
-- (see config/database.js). No CREATE DATABASE/USE here so the same schema
-- works on managed MySQL hosts where the database name is fixed.
-- ============================================================

-- ── USERS ──
CREATE TABLE IF NOT EXISTS Users (
    UserID INT AUTO_INCREMENT PRIMARY KEY,
    FirstName VARCHAR(50) NOT NULL,
    LastName VARCHAR(50) NOT NULL,
    Email VARCHAR(100) NOT NULL UNIQUE,
    PasswordHash VARCHAR(255) NOT NULL,
    PhoneNumber VARCHAR(20) NOT NULL,
    DateRegistered DATETIME DEFAULT CURRENT_TIMESTAMP,
    IsActive BOOLEAN DEFAULT TRUE,
    FailedLoginAttempts INT DEFAULT 0,
    LockedUntil DATETIME DEFAULT NULL,
    ProfilePicture MEDIUMTEXT DEFAULT NULL
) ENGINE=InnoDB;

-- ── ACCOUNTS (1:1 with Users) ──
CREATE TABLE IF NOT EXISTS Accounts (
    AccountID INT AUTO_INCREMENT PRIMARY KEY,
    UserID INT NOT NULL UNIQUE,
    Balance DECIMAL(12,2) DEFAULT 0.00,
    LowBalanceThreshold DECIMAL(10,2) DEFAULT 50.00,
    LastUpdated DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ── VEHICLES (M:1 with Users) ──
CREATE TABLE IF NOT EXISTS Vehicles (
    VehicleID INT AUTO_INCREMENT PRIMARY KEY,
    UserID INT NOT NULL,
    LicencePlate VARCHAR(20) NOT NULL UNIQUE,
    Make VARCHAR(50) NOT NULL,
    Model VARCHAR(50) NOT NULL,
    Year YEAR NOT NULL,
    VehicleClass ENUM('Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck') NOT NULL DEFAULT 'Class2_LightVehicle',
    DateAdded DATETIME DEFAULT CURRENT_TIMESTAMP,
    IsActive TINYINT(1) NOT NULL DEFAULT 1,
    FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ── TOLL GATES ──
CREATE TABLE IF NOT EXISTS TollGates (
    GateID INT AUTO_INCREMENT PRIMARY KEY,
    GateName VARCHAR(100) NOT NULL,
    Location VARCHAR(200) NOT NULL,
    Route VARCHAR(100) NOT NULL,
    Province VARCHAR(50) NOT NULL,
    IsActive BOOLEAN DEFAULT TRUE
) ENGINE=InnoDB;

-- ── TARIFF RATES (M:1 with TollGates) ──
CREATE TABLE IF NOT EXISTS TariffRates (
    TariffID INT AUTO_INCREMENT PRIMARY KEY,
    GateID INT NOT NULL,
    VehicleClass ENUM('Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck') NOT NULL,
    Amount DECIMAL(8,2) NOT NULL,
    Currency VARCHAR(3) DEFAULT 'ZMW',
    FOREIGN KEY (GateID) REFERENCES TollGates(GateID) ON DELETE CASCADE,
    UNIQUE KEY unique_gate_class (GateID, VehicleClass)
) ENGINE=InnoDB;

-- ── TRANSACTIONS ──
CREATE TABLE IF NOT EXISTS Transactions (
    TransactionID INT AUTO_INCREMENT PRIMARY KEY,
    AccountID INT NOT NULL,
    VehicleID INT NOT NULL,
    GateID INT NOT NULL,
    Amount DECIMAL(10,2) NOT NULL,
    TransactionDateTime DATETIME DEFAULT CURRENT_TIMESTAMP,
    Status ENUM('Completed', 'Failed', 'Pending') NOT NULL DEFAULT 'Pending',
    Currency VARCHAR(3) DEFAULT 'ZMW',
    BalanceAfter DECIMAL(12,2),
    FOREIGN KEY (AccountID) REFERENCES Accounts(AccountID),
    FOREIGN KEY (VehicleID) REFERENCES Vehicles(VehicleID),
    FOREIGN KEY (GateID) REFERENCES TollGates(GateID)
) ENGINE=InnoDB;

-- ── TOP-UP RECORDS ──
CREATE TABLE IF NOT EXISTS TopUps (
    TopUpID INT AUTO_INCREMENT PRIMARY KEY,
    AccountID INT NOT NULL,
    Amount DECIMAL(10,2) NOT NULL,
    Provider ENUM('MTN_Money', 'Airtel_Money', 'Zamtel_Kwacha') NOT NULL,
    PhoneNumber VARCHAR(20) NOT NULL,
    TransactionRef VARCHAR(100) UNIQUE,
    Status ENUM('Completed', 'Failed', 'Pending') NOT NULL DEFAULT 'Pending',
    CreatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    CompletedAt DATETIME DEFAULT NULL,
    Currency VARCHAR(3) DEFAULT 'ZMW',
    FOREIGN KEY (AccountID) REFERENCES Accounts(AccountID)
) ENGINE=InnoDB;

-- ── NOTIFICATIONS ──
CREATE TABLE IF NOT EXISTS Notifications (
    NotificationID INT AUTO_INCREMENT PRIMARY KEY,
    UserID INT NOT NULL,
    Title VARCHAR(200) NOT NULL,
    Message TEXT NOT NULL,
    Type ENUM('toll_deduction', 'low_balance', 'topup_success', 'topup_failed', 'account', 'system') NOT NULL,
    IsRead BOOLEAN DEFAULT FALSE,
    CreatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ── PASSWORD RESETS ──
-- One-time codes for road-user password reset. Only a hash of the code is stored.
CREATE TABLE IF NOT EXISTS PasswordResets (
    ResetID INT AUTO_INCREMENT PRIMARY KEY,
    UserID INT NOT NULL,
    CodeHash CHAR(64) NOT NULL,
    ExpiresAt DATETIME NOT NULL,
    Attempts INT NOT NULL DEFAULT 0,
    UsedAt DATETIME NULL,
    CreatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE,
    INDEX idx_reset_user (UserID, UsedAt)
) ENGINE=InnoDB;

-- ── ADMINS ──
CREATE TABLE IF NOT EXISTS Admins (
    AdminID INT AUTO_INCREMENT PRIMARY KEY,
    Name VARCHAR(100) NOT NULL,
    Email VARCHAR(100) NOT NULL UNIQUE,
    PasswordHash VARCHAR(255) NOT NULL,
    Role ENUM('SuperAdmin', 'Staff') NOT NULL DEFAULT 'Staff',
    LastLogin DATETIME DEFAULT NULL,
    IsActive BOOLEAN DEFAULT TRUE
) ENGINE=InnoDB;

-- ── TOLL ATTENDANTS (staff assigned to a toll gate) ──
CREATE TABLE IF NOT EXISTS Attendants (
    AttendantID INT AUTO_INCREMENT PRIMARY KEY,
    EmployeeNumber VARCHAR(30) NOT NULL UNIQUE,
    FirstName VARCHAR(50) NOT NULL,
    LastName VARCHAR(50) NOT NULL,
    Email VARCHAR(100) NOT NULL UNIQUE,
    PasswordHash VARCHAR(255) NOT NULL,
    PhoneNumber VARCHAR(20) NOT NULL,
    AssignedGateID INT DEFAULT NULL,
    IsActive BOOLEAN DEFAULT TRUE,
    FailedLoginAttempts INT DEFAULT 0,
    LockedUntil DATETIME DEFAULT NULL,
    DateCreated DATETIME DEFAULT CURRENT_TIMESTAMP,
    LastLogin DATETIME DEFAULT NULL,
    FOREIGN KEY (AssignedGateID) REFERENCES TollGates(GateID) ON DELETE SET NULL
) ENGINE=InnoDB;

-- ── ATTENDANT SHIFTS (clock-in on login, clock-out on logout) ──
CREATE TABLE IF NOT EXISTS Shifts (
    ShiftID INT AUTO_INCREMENT PRIMARY KEY,
    AttendantID INT NOT NULL,
    GateID INT NOT NULL,
    ClockIn DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ClockOut DATETIME DEFAULT NULL,
    ClockOutType ENUM('Logout', 'Admin', 'Auto') DEFAULT NULL,
    LastActivity DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (AttendantID) REFERENCES Attendants(AttendantID) ON DELETE CASCADE,
    FOREIGN KEY (GateID) REFERENCES TollGates(GateID),
    INDEX idx_shift_open (AttendantID, ClockOut),
    INDEX idx_shift_clockin (ClockIn)
) ENGINE=InnoDB;

-- ── CASH TOLLS (collected by an attendant; initiated, then confirmed or cancelled) ──
-- Online (wallet) tolls are recorded in Transactions and credited to the
-- attendant on duty automatically. Cash tolls are recorded here, only once the
-- attendant confirms the cash was received, and may be for unregistered
-- vehicles (VehicleID NULL; class chosen by the attendant).
CREATE TABLE IF NOT EXISTS CashTolls (
    CashTollID INT AUTO_INCREMENT PRIMARY KEY,
    ShiftID INT NOT NULL,
    AttendantID INT NOT NULL,
    GateID INT NOT NULL,
    LicencePlate VARCHAR(20) NOT NULL,
    VehicleID INT DEFAULT NULL,
    VehicleClass ENUM('Class1_Motorcycle', 'Class2_LightVehicle', 'Class3_Minibus', 'Class4_HeavyBus', 'Class5_LightTruck', 'Class6_HeavyTruck') NOT NULL,
    Amount DECIMAL(10,2) NOT NULL,
    AmountReceived DECIMAL(10,2) DEFAULT NULL,
    Status ENUM('Initiated', 'Processing', 'Confirmed', 'Cancelled') NOT NULL DEFAULT 'Initiated',
    ReceiptNumber VARCHAR(30) DEFAULT NULL UNIQUE,
    InitiatedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    ResolvedAt DATETIME DEFAULT NULL,
    Note VARCHAR(255) DEFAULT NULL,
    FOREIGN KEY (ShiftID) REFERENCES Shifts(ShiftID) ON DELETE CASCADE,
    FOREIGN KEY (AttendantID) REFERENCES Attendants(AttendantID) ON DELETE CASCADE,
    FOREIGN KEY (GateID) REFERENCES TollGates(GateID),
    FOREIGN KEY (VehicleID) REFERENCES Vehicles(VehicleID) ON DELETE SET NULL,
    INDEX idx_cash_shift (ShiftID, Status),
    INDEX idx_cash_gate_day (GateID, ResolvedAt)
) ENGINE=InnoDB;

-- ── FREQUENT-TRAVELLER WAIVERS ──
-- Awarded by an administrator to a vehicle that reached the trip threshold at
-- one plaza (see utils/reportMetrics.js WAIVER_RULE). While Active and within
-- ValidFrom..ValidTo, tolls for that vehicle at that plaza are recorded at K0
-- with Transactions.WaiverID set, so the trip stays in the audit trail.
CREATE TABLE IF NOT EXISTS Waivers (
    WaiverID INT AUTO_INCREMENT PRIMARY KEY,
    VehicleID INT NOT NULL,
    GateID INT NOT NULL,
    UserID INT NOT NULL,
    TripsAtAward INT NOT NULL,
    ValidFrom DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ValidTo DATETIME NOT NULL,
    Status ENUM('Active', 'Revoked') NOT NULL DEFAULT 'Active',
    AwardedBy INT NOT NULL,
    AwardedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
    RevokedBy INT DEFAULT NULL,
    RevokedAt DATETIME DEFAULT NULL,
    Note VARCHAR(255) DEFAULT NULL,
    FOREIGN KEY (VehicleID) REFERENCES Vehicles(VehicleID),
    FOREIGN KEY (GateID) REFERENCES TollGates(GateID),
    FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE,
    FOREIGN KEY (AwardedBy) REFERENCES Admins(AdminID),
    INDEX idx_waiver_lookup (VehicleID, GateID, Status, ValidTo)
) ENGINE=InnoDB;
