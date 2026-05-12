import * as dotenv from "dotenv";
dotenv.config();

import { createPool, closePool, query } from "./client.js";
import { logger } from "../utils/logger.js";

async function seed(): Promise<void> {
  createPool();

  await query(`
    INSERT INTO pincode VALUES
      ('500001','HYD','Hyderabad','Telangana'),
      ('500032','HYD','Hyderabad','Telangana'),
      ('500081','HYD','Hyderabad','Telangana'),
      ('560001','BLR','Bangalore','Karnataka'),
      ('560100','BLR','Bangalore','Karnataka'),
      ('400001','MUM','Mumbai','Maharashtra'),
      ('400050','MUM','Mumbai','Maharashtra'),
      ('110001','DEL','New Delhi','Delhi'),
      ('110020','DEL','New Delhi','Delhi'),
      ('520001','VJA','Vijayawada','Andhra Pradesh'),
      ('520010','VJA','Vijayawada','Andhra Pradesh'),
      ('506001','WGL','Warangal','Telangana'),
      ('411001','PNE','Pune','Maharashtra'),
      ('411014','PNE','Pune','Maharashtra'),
      ('600001','CHN','Chennai','Tamil Nadu'),
      ('517501','TPT','Tirupati','Andhra Pradesh'),
      ('518001','KNL','Kurnool','Andhra Pradesh')
    ON CONFLICT DO NOTHING
  `);

  // ── Metro districts ─────────────────────────────────────────────────────────
  await query(`
    INSERT INTO metro_district VALUES
      ('HYD','Hyderabad'),
      ('BLR','Bangalore'),
      ('MUM','Mumbai'),
      ('DEL','Delhi'),
      ('PNE','Pune'),
      ('CHN','Chennai')
    ON CONFLICT DO NOTHING
  `);

  // ── UAP operators ───────────────────────────────────────────────────────────
  await query(`
    INSERT INTO uap VALUES
      ('UAP001','TSRTC Cargo','BUS','active'),
      ('UAP002','APSRTC Express','BUS','active'),
      ('UAP003','Indian Railways Parcel','RAIL','active'),
      ('UAP004','KPN Travels Cargo','BUS','active')
    ON CONFLICT DO NOTHING
  `);

  // ── Lanes (directional) ─────────────────────────────────────────────────────
  await query(`
    INSERT INTO lane VALUES
      ('LN001','HYD','VJA'),
      ('LN002','VJA','HYD'),
      ('LN003','HYD','BLR'),
      ('LN004','BLR','HYD'),
      ('LN005','MUM','PNE'),
      ('LN006','PNE','MUM'),
      ('LN007','HYD','WGL'),
      ('LN008','BLR','CHN'),
      ('LN009','DEL','MUM')
    ON CONFLICT DO NOTHING
  `);

  // ── UAP lane contracts ──────────────────────────────────────────────────────
  await query(`
    INSERT INTO uap_lane VALUES
      ('UL001','UAP001','LN001',50,'active'),
      ('UL002','UAP002','LN002',40,'active'),
      ('UL003','UAP003','LN003',100,'active'),
      ('UL004','UAP004','LN004',60,'active'),
      ('UL005','UAP001','LN005',80,'active'),
      ('UL006','UAP002','LN006',80,'active'),
      ('UL007','UAP001','LN007',30,'active'),
      ('UL008','UAP003','LN008',120,'active'),
      ('UL009','UAP003','LN009',200,'active')
    ON CONFLICT DO NOTHING
  `);

  // ── Dispatch schedules ──────────────────────────────────────────────────────
  // HYD→VJA: daily morning + Mon/Wed/Fri evening
  const schedules: [string, string, number, string, string][] = [];
  for (let d = 0; d <= 6; d++) {
    schedules.push([`SC-HV-M-${d}`, 'UL001', d, '06:00', '05:00']);
  }
  for (const d of [1, 3, 5]) {
    schedules.push([`SC-HV-E-${d}`, 'UL001', d, '18:00', '17:00']);
  }
  // VJA→HYD: Mon/Wed/Fri
  for (const d of [1, 3, 5]) {
    schedules.push([`SC-VH-${d}`, 'UL002', d, '08:00', '07:00']);
  }
  // HYD→BLR: daily (rail)
  for (let d = 0; d <= 6; d++) {
    schedules.push([`SC-HB-${d}`, 'UL003', d, '07:30', '06:30']);
  }
  // BLR→HYD: Mon/Thu
  for (const d of [1, 4]) {
    schedules.push([`SC-BH-${d}`, 'UL004', d, '09:00', '08:00']);
  }
  // MUM→PNE: Mon/Wed/Fri
  for (const d of [1, 3, 5]) {
    schedules.push([`SC-MP-${d}`, 'UL005', d, '10:00', '09:00']);
  }
  // HYD→WGL: Mon/Thu
  for (const d of [1, 4]) {
    schedules.push([`SC-HW-${d}`, 'UL007', d, '11:00', '10:00']);
  }
  // BLR→CHN: Sun/Tue/Thu (rail)
  for (const d of [0, 2, 4]) {
    schedules.push([`SC-BC-${d}`, 'UL008', d, '08:00', '07:00']);
  }
  // DEL→MUM: Mon-Fri (rail)
  for (let d = 1; d <= 5; d++) {
    schedules.push([`SC-DM-${d}`, 'UL009', d, '06:00', '05:00']);
  }

  for (const [scheduleId, uapLaneId, dow, dt, ct] of schedules) {
    await query(
      `INSERT INTO dispatch_schedule VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [scheduleId, uapLaneId, dow, dt, ct]
    );
  }

  // ── APP pickup coverage ─────────────────────────────────────────────────────
  const appPickup: [string, string][] = [
    ['APP001','500001'],['APP001','500032'],['APP001','500081'],
    ['APP002','560001'],['APP002','560100'],
    ['APP003','400001'],['APP003','400050'],
    ['APP004','110001'],['APP004','110020'],
    ['APP005','411001'],['APP005','411014'],
    ['APP006','600001'],
  ];
  for (const [appId, pin] of appPickup) {
    await query(
      `INSERT INTO app_pickup_pincode VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [appId, pin]
    );
  }

  // ── APP delivery coverage (metro last-mile + VJA semi-metro) ───────────────
  const appDelivery: [string, string][] = [
    ...appPickup,
    ['APP007','520001'],['APP007','520010'],
  ];
  for (const [appId, pin] of appDelivery) {
    await query(
      `INSERT INTO app_delivery_pincode VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [appId, pin]
    );
  }

  // ── DP coverage (non-metro last-mile) ──────────────────────────────────────
  const dpPins: [string, string][] = [
    ['DP001','520001'],['DP001','520010'],
    ['DP002','506001'],
    ['DP003','517501'],
  ];
  for (const [dpId, pin] of dpPins) {
    await query(
      `INSERT INTO dp_pincode VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [dpId, pin]
    );
  }

  await closePool();
  logger.info("Seed complete");
  logger.info("Pincodes: HYD, BLR, MUM, DEL, PNE, CHN, VJA, WGL, TPT, KNL");
  logger.info("UAPs: TSRTC, APSRTC, Indian Railways, KPN Travels");
  logger.info("Lanes: HYD↔VJA, HYD↔BLR, MUM↔PNE, HYD→WGL, BLR→CHN, DEL→MUM");
  logger.info("APPs: 7 metro partners  |  DPs: 3 non-metro gig workers");
}

seed().catch(err => {
  logger.error({ err }, "Seed failed");
  process.exit(1);
});
