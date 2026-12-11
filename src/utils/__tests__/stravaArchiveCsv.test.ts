import { describe, expect, it } from 'vitest';
import { archiveActivities, parseCsv } from '../../services/stravaArchive/csv';

describe('parseCsv', () => {
  it('parses plain rows', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('keeps commas inside quoted fields', () => {
    expect(parseCsv('a,b\n"x,y",z')).toEqual([
      ['a', 'b'],
      ['x,y', 'z'],
    ]);
  });

  it('unescapes doubled quotes inside quoted fields', () => {
    expect(parseCsv('a\n"say ""hi"""')).toEqual([['a'], ['say "hi"']]);
  });

  it('keeps line breaks inside quoted fields', () => {
    expect(parseCsv('a,b\n"line1\nline2",z\n')).toEqual([
      ['a', 'b'],
      ['line1\nline2', 'z'],
    ]);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n3,4\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('keeps CRLF inside quoted fields', () => {
    expect(parseCsv('a\r\n"x\r\ny"\r\n')).toEqual([['a'], ['x\r\ny']]);
  });

  it('returns no rows for empty input', () => {
    expect(parseCsv('')).toEqual([]);
  });

  it('ignores a trailing newline and blank lines', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\n\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps the last row when there is no trailing newline', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps empty fields inside a row', () => {
    expect(parseCsv('a,b,c\n1,,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });
});

describe('archiveActivities', () => {
  it('finds the id and file columns with English headers', () => {
    const csv = [
      'Activity ID,Activity Date,Activity Name,Activity Type,Filename',
      '111,"Nov 20, 2026, 8:00:00 AM",Morning Ride,Ride,activities/111.fit.gz',
      '222,"Nov 21, 2026, 8:00:00 AM",Evening Ride,Ride,activities/222.fit.gz',
    ].join('\n');
    expect(archiveActivities(csv)).toEqual([
      { id: '111', file: 'activities/111.fit.gz', name: 'Morning Ride', type: 'Ride' },
      { id: '222', file: 'activities/222.fit.gz', name: 'Evening Ride', type: 'Ride' },
    ]);
  });

  it('finds the id and file columns with Italian headers', () => {
    const csv = [
      'ID attività,Data attività,Nome attività,Tipo di attività,Nome del file',
      '333,"20 nov 2026, 08:00:00",Giro mattutino,Giro in bici,activities/333.fit.gz',
    ].join('\r\n');
    expect(archiveActivities(csv)).toEqual([{ id: '333', file: 'activities/333.fit.gz', name: 'Giro mattutino', type: 'Giro in bici' }]);
  });

  it('skips rows without a recording', () => {
    const csv = [
      'Activity ID,Activity Name,Filename',
      '1,Ride,activities/1.fit.gz',
      '2,Manual entry,',
      '3,Ride,activities/3.fit.gz',
    ].join('\n');
    expect(archiveActivities(csv).map((a) => a.id)).toEqual(['1', '3']);
  });

  it('keeps .fit.gz, .gpx and .tcx paths', () => {
    const csv = [
      'Activity ID,Filename',
      '1,activities/1.fit.gz',
      '2,activities/2.gpx',
      '3,activities/3.tcx',
    ].join('\n');
    expect(archiveActivities(csv)).toEqual([
      { id: '1', file: 'activities/1.fit.gz' },
      { id: '2', file: 'activities/2.gpx' },
      { id: '3', file: 'activities/3.tcx' },
    ]);
  });

  it('skips rows whose first column is not a numeric id', () => {
    const csv = ['Activity ID,Filename', 'abc,activities/1.fit.gz', '2,activities/2.fit.gz'].join(
      '\n',
    );
    expect(archiveActivities(csv)).toEqual([{ id: '2', file: 'activities/2.fit.gz' }]);
  });

  it('ignores a UTF-8 byte order mark', () => {
    const csv = '﻿Activity ID,Filename\n1,activities/1.fit.gz\n';
    expect(archiveActivities(csv)).toEqual([{ id: '1', file: 'activities/1.fit.gz' }]);
  });

  it('returns nothing for empty input, a header only, or no recordings', () => {
    expect(archiveActivities('')).toEqual([]);
    expect(archiveActivities('Activity ID,Filename\n')).toEqual([]);
    expect(archiveActivities('Activity ID,Filename\n1,\n2,\n')).toEqual([]);
  });
});
