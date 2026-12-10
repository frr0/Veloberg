import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CYCLING_POWER_MEASUREMENT_CHAR_UUID,
  CYCLING_POWER_SERVICE_UUID,
  FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID,
  FTMS_SERVICE_UUID,
  INDOOR_BIKE_DATA_CHAR_UUID,
  TrainerBluetoothService,
  type TrainerDataUpdate,
} from '../../services/bluetooth/ftms';
import {
  CSC_MEASUREMENT_CHAR_UUID,
  CSC_SERVICE_UUID,
  CadenceBluetoothService,
  type CscDataUpdate,
} from '../../services/bluetooth/csc';

// A fake Web Bluetooth stack: the services drive it exactly as they drive a
// real trainer, so these tests cover connection, parsing and control point
// writes through the public API only.

class FakeCharacteristic extends EventTarget {
  value: DataView | undefined;
  written: number[][] = [];
  failWithResponse = false;
  startNotifications = vi.fn(async () => this);
  writeValueWithResponse = vi.fn(async (buffer: Uint8Array) => {
    if (this.failWithResponse) throw new Error('GATT operation failed');
    this.written.push([...buffer]);
  });
  writeValueWithoutResponse = vi.fn(async (buffer: Uint8Array) => {
    this.written.push([...buffer]);
  });

  emit(bytes: number[]): void {
    this.value = new DataView(new Uint8Array(bytes).buffer);
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

function fakeDevice(services: Record<number, Record<number, FakeCharacteristic>>) {
  const server = {
    connected: true,
    getPrimaryService: vi.fn(async (uuid: number) => {
      const chars = services[uuid];
      if (!chars) throw new Error(`No service ${uuid}`);
      return {
        getCharacteristic: vi.fn(async (charUuid: number) => {
          const char = chars[charUuid];
          if (!char) throw new Error(`No characteristic ${charUuid}`);
          return char;
        }),
      };
    }),
    disconnect: vi.fn(() => {
      server.connected = false;
    }),
  };
  const device = {
    name: 'Test Device',
    addEventListener: vi.fn(),
    gatt: { connect: vi.fn(async () => server) },
  };
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: vi.fn(async () => device) } });
  return { device, server };
}

const openSensors: CadenceBluetoothService[] = [];

afterEach(() => {
  // Disconnecting clears the cadence watchdog interval.
  openSensors.splice(0).forEach((sensor) => sensor.disconnect());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// --- FTMS -------------------------------------------------------------------

async function connectFtmsTrainer() {
  const bikeData = new FakeCharacteristic();
  const controlPoint = new FakeCharacteristic();
  fakeDevice({
    [FTMS_SERVICE_UUID]: {
      [INDOOR_BIKE_DATA_CHAR_UUID]: bikeData,
      [FITNESS_MACHINE_CONTROL_POINT_CHAR_UUID]: controlPoint,
    },
  });
  const updates: TrainerDataUpdate[] = [];
  const trainer = new TrainerBluetoothService();
  const name = await trainer.connect((u) => updates.push(u), () => {});
  return { trainer, bikeData, controlPoint, updates, name };
}

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
const u24 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];

describe('FTMS Indoor Bike Data (0x2AD2)', () => {
  it('connects, requests control and reports the device name', async () => {
    const { controlPoint, name } = await connectFtmsTrainer();
    expect(name).toBe('Test Device');
    expect(controlPoint.startNotifications).toHaveBeenCalled();
    expect(controlPoint.written).toEqual([[0x00]]);
  });

  it('reads speed, cadence and power from the most common packet', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    // Flags 0x0044: speed present (bit 0 clear), cadence (bit 2), power (bit 6).
    bikeData.emit([...u16(0x0044), ...u16(3250), ...u16(180), ...u16(250)]);
    expect(updates).toEqual([
      { instantaneousSpeedKmh: 32.5, instantaneousCadence: 90, instantaneousPower: 250 },
    ]);
  });

  it('omits speed when the More Data bit is set', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    bikeData.emit([...u16(0x0041), ...u16(300)]);
    expect(updates).toEqual([{ instantaneousPower: 300 }]);
  });

  it('skips every optional field it does not report, in spec order', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    // Bits 1-9 set, bit 0 clear: every field up to heart rate is present.
    bikeData.emit([
      ...u16(0x03fe),
      ...u16(2875), // instantaneous speed 28.75 km/h
      ...u16(2500), // average speed (skipped)
      ...u16(170), // instantaneous cadence 85 rpm
      ...u16(160), // average cadence (skipped)
      ...u24(123456), // total distance, metres
      ...u16(12), // resistance level
      ...u16(275), // instantaneous power
      ...u16(240), // average power (skipped)
      ...u16(512), 0x30, 0x00, 0x09, // expended energy, 5 bytes (skipped)
      142, // heart rate
    ]);
    expect(updates).toEqual([
      {
        instantaneousSpeedKmh: 28.8,
        instantaneousCadence: 85,
        totalDistanceMeters: 123456,
        resistanceLevel: 12,
        instantaneousPower: 275,
        heartRate: 142,
      },
    ]);
  });

  it('reads a negative resistance level as signed', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    bikeData.emit([...u16(0x0021), ...u16(-5 & 0xffff)]);
    expect(updates).toEqual([{ resistanceLevel: -5 }]);
  });

  it('never reports negative power', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    bikeData.emit([...u16(0x0041), ...u16(-20 & 0xffff)]);
    expect(updates).toEqual([{ instantaneousPower: 0 }]);
  });

  it('ignores fields cut off by a truncated packet', async () => {
    const { bikeData, updates } = await connectFtmsTrainer();
    bikeData.emit([...u16(0x0044), ...u16(1000), 0xb4]);
    bikeData.emit([0x44]);
    expect(updates).toEqual([{ instantaneousSpeedKmh: 10 }, {}]);
  });
});

describe('FTMS Control Point (0x2AD9)', () => {
  it('writes ERG target power as op code 0x05 with uint16 watts', async () => {
    const { trainer, controlPoint } = await connectFtmsTrainer();
    controlPoint.written = [];
    expect(await trainer.setTargetPower(250)).toBe(true);
    expect(await trainer.setTargetPower(249.6)).toBe(true);
    expect(controlPoint.written).toEqual([
      [0x05, ...u16(250)],
      [0x05, ...u16(250)],
    ]);
  });

  it('clamps target power to 0-2500 W', async () => {
    const { trainer, controlPoint } = await connectFtmsTrainer();
    controlPoint.written = [];
    await trainer.setTargetPower(3000);
    await trainer.setTargetPower(-50);
    expect(controlPoint.written).toEqual([
      [0x05, ...u16(2500)],
      [0x05, ...u16(0)],
    ]);
  });

  it('writes simulation parameters as op code 0x11 with no wind', async () => {
    const { trainer, controlPoint } = await connectFtmsTrainer();
    controlPoint.written = [];
    await trainer.setSimulationGrade(5.5, 0.004, 0.51);
    await trainer.setSimulationGrade(-3, 0.004, 0.51);
    expect(controlPoint.written).toEqual([
      [0x11, 0, 0, ...u16(550), 40, 51],
      [0x11, 0, 0, ...u16(-300 & 0xffff), 40, 51],
    ]);
  });

  it('clamps the grade to +-40 % and Crr, Cw to one byte', async () => {
    const { trainer, controlPoint } = await connectFtmsTrainer();
    controlPoint.written = [];
    await trainer.setSimulationGrade(55, 0.1, 5);
    await trainer.setSimulationGrade(-55, -1, -1);
    expect(controlPoint.written).toEqual([
      [0x11, 0, 0, ...u16(4000), 255, 255],
      [0x11, 0, 0, ...u16(-4000 & 0xffff), 0, 0],
    ]);
  });

  it('falls back to a write without response when the trainer refuses one with response', async () => {
    const { trainer, controlPoint } = await connectFtmsTrainer();
    controlPoint.written = [];
    controlPoint.failWithResponse = true;
    expect(await trainer.setTargetPower(200)).toBe(true);
    expect(controlPoint.writeValueWithoutResponse).toHaveBeenCalledTimes(1);
    expect(controlPoint.written).toEqual([[0x05, ...u16(200)]]);
  });
});

describe('Cycling Power Measurement (0x2A63) fallback', () => {
  async function connectPowerMeter() {
    const power = new FakeCharacteristic();
    fakeDevice({ [CYCLING_POWER_SERVICE_UUID]: { [CYCLING_POWER_MEASUREMENT_CHAR_UUID]: power } });
    const updates: TrainerDataUpdate[] = [];
    const trainer = new TrainerBluetoothService();
    await trainer.connect((u) => updates.push(u), () => {});
    return { trainer, power, updates };
  }

  it('reads instantaneous power when the device has no FTMS service', async () => {
    const { power, updates } = await connectPowerMeter();
    power.emit([...u16(0x0000), ...u16(300)]);
    power.emit([...u16(0x0020), ...u16(-1 & 0xffff), ...u16(16), ...u16(2048)]);
    expect(updates).toEqual([{ instantaneousPower: 300 }, { instantaneousPower: 0 }]);
  });

  it('ignores packets shorter than flags plus power', async () => {
    const { power, updates } = await connectPowerMeter();
    power.emit([0x00, 0x00, 0x2c]);
    expect(updates).toEqual([{}]);
  });

  it('cannot set ERG power without a control point', async () => {
    const { trainer } = await connectPowerMeter();
    expect(await trainer.setTargetPower(200)).toBe(false);
  });
});

// --- CSC --------------------------------------------------------------------

async function connectCadenceSensor() {
  const measurement = new FakeCharacteristic();
  fakeDevice({ [CSC_SERVICE_UUID]: { [CSC_MEASUREMENT_CHAR_UUID]: measurement } });
  const updates: CscDataUpdate[] = [];
  const sensor = new CadenceBluetoothService();
  openSensors.push(sensor);
  await sensor.connect((u) => updates.push(u), () => {});
  return { sensor, measurement, updates };
}

// Flags bit 1: crank revolution data (uint16 revolutions, uint16 time in 1/1024 s).
const crank = (revs: number, time: number) => [0x02, ...u16(revs), ...u16(time)];

describe('CSC Measurement (0x2A5B)', () => {
  it('needs two packets before it reports cadence', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 0));
    expect(updates).toEqual([]);
    measurement.emit(crank(12, 1024)); // 2 revolutions in 1 s
    expect(updates).toEqual([{ cadenceRpm: 120 }]);
  });

  it('skips wheel data when both wheel and crank data are present', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    const wheel = [0x10, 0x27, 0x00, 0x00, ...u16(5000)];
    measurement.emit([0x03, ...wheel, ...u16(100), ...u16(2048)]);
    measurement.emit([0x03, ...wheel, ...u16(103), ...u16(4096)]); // 3 revolutions in 2 s
    expect(updates).toEqual([{ cadenceRpm: 90 }]);
  });

  it('handles the rollover of both 16-bit counters', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(65535, 65000));
    measurement.emit(crank(1, (65000 + 1024) % 65536));
    expect(updates).toEqual([{ cadenceRpm: 120 }]);
  });

  it('reports nothing for a repeated packet (no new crank event)', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 1000));
    measurement.emit(crank(10, 1000));
    expect(updates).toEqual([]);
  });

  it('drops implausible cadence above 250 rpm', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 0));
    measurement.emit(crank(20, 1024)); // 600 rpm
    expect(updates).toEqual([]);
  });

  it('ignores wheel-only and truncated packets', async () => {
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit([0x01, 0x10, 0x27, 0x00, 0x00, ...u16(5000)]);
    measurement.emit([0x02, 0x0a]);
    measurement.emit([]);
    expect(updates).toEqual([]);
  });

  it('reports 0 rpm when no crank event arrives for more than 2.5 s', async () => {
    vi.useFakeTimers();
    const { measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 0));
    measurement.emit(crank(12, 1024));
    vi.advanceTimersByTime(2000);
    expect(updates).toEqual([{ cadenceRpm: 120 }]);
    vi.advanceTimersByTime(1500);
    expect(updates.at(-1)).toEqual({ cadenceRpm: 0 });
  });

  it('does not report 0 rpm right after reconnecting', async () => {
    vi.useFakeTimers();
    const { sensor, measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 0));
    measurement.emit(crank(12, 1024));
    sensor.disconnect();
    vi.advanceTimersByTime(10_000);
    const reconnected = new FakeCharacteristic();
    fakeDevice({ [CSC_SERVICE_UUID]: { [CSC_MEASUREMENT_CHAR_UUID]: reconnected } });
    await sensor.connect((u) => updates.push(u), () => {});
    vi.advanceTimersByTime(1500);
    expect(updates).toEqual([{ cadenceRpm: 120 }]);
  });

  it('starts from scratch after a disconnect', async () => {
    const { sensor, measurement, updates } = await connectCadenceSensor();
    measurement.emit(crank(10, 0));
    sensor.disconnect();
    // A fresh characteristic, as after a real reconnection: one listener only.
    const reconnected = new FakeCharacteristic();
    fakeDevice({ [CSC_SERVICE_UUID]: { [CSC_MEASUREMENT_CHAR_UUID]: reconnected } });
    await sensor.connect((u) => updates.push(u), () => {});
    reconnected.emit(crank(12, 1024));
    expect(updates).toEqual([]);
    reconnected.emit(crank(14, 2048));
    expect(updates).toEqual([{ cadenceRpm: 120 }]);
  });
});
