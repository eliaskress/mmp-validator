#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { scan, version } from './scan.mjs';
const help = `Usage
  bj-mmp scan --root PATH --config FILE [--format json] [--check]

Scan exit codes with --check
  0  Completed scan with no confirmed violations
  1  Confirmed missing or incorrectly wired requirement
  2  Incomplete evidence or invalid input
`;
function json(path) {
  const contents = readFileSync(path, 'utf8');
  try { return JSON.parse(contents); }
  catch { throw Error('The supplied input is not valid JSON.'); }
}

async function run([command, ...args]) {
  if (!command || ['--help', 'help'].includes(command)) { console.log(help); return; }
  if (command === '--version') { console.log(version); return; }
  if (command === 'scan') {
    const { values } = parseArgs({ args, options: {
      root: { type: 'string', default: '.' }, config: { type: 'string' },
      format: { type: 'string', default: 'text' }, check: { type: 'boolean' },
    } });
    if (!values.config || !['json', 'text'].includes(values.format)) throw Error('Provide --config and a valid format.');
    const report = scan(values.root, json(values.config));
    if (values.format === 'json') console.log(JSON.stringify(report, null, 2));
    else {
      console.log(report.target + ' · ' + report.coverage.status + ' source coverage');
      for (const gap of report.coverage.gaps) console.log('coverage ' + gap.file + ' · ' + gap.reason);
      for (const finding of report.findings) {
        const evidence = finding.path.map(({ file, line, symbol }) => file + ':' + line + ' ' + symbol).join(' → ');
        console.log(finding.status.padEnd(12) + finding.id + ' · ' + finding.detail + (evidence ? '\n             ' + evidence : ''));
      }
    }
    if (values.check) {
      if (report.findings.some(f => f.status === 'incorrect' || f.status === 'missing')) process.exitCode = 1;
      else if (report.coverage.status === 'incomplete' || report.findings.some(f => f.status === 'unresolved')) process.exitCode = 2;
    }
    return;
  }
  throw Error('Unknown command. Run bj-mmp --help.');
}

try { await run(process.argv.slice(2)); }
catch (error) {
  console.error('bj-mmp: ' + error.message);
  process.exitCode = 2;
}
