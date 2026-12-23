import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const base = ['--exchange','gateio','--market','spot','--symbol','BTC/USDT','--side','buy','--quote-amount','50',
  '--runs','1','--interval','1h'];
function cli(command, args, env = {}) {
  return spawnSync(process.execPath,['--import','./test/offline.mjs','--import','./test/gate-mock.mjs','dist/cli.js',command,...args],
    {encoding:'utf8', env:{...process.env,...env}});
}
test('CLI plan, default dry-run and status', t => {
  const dir = mkdtempSync(join(tmpdir(),'dca-cli-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const journal = join(dir,'test.jsonl');
  const args = [...base,'--fixture','--format','json'];
  const plan = cli('plan',args);
  assert.equal(plan.status,0,plan.stderr);
  assert.equal(JSON.parse(plan.stdout).price,'29970');
  const run = cli('run',[...args,'--journal',journal]);
  assert.equal(run.status,0,run.stderr);
  assert.equal(JSON.parse(run.stdout).mode,'dry_run');
  assert.equal(cli('status',['--journal',journal,'--format','json']).stdout,run.stdout);
  assert.match(cli('plan',[...base,'--fixture']).stdout,/quantity\s+0.00166/);
});
test('CLI live requires keys, refuses caps, submits and cancels using mocked SDK', t => {
  const dir = mkdtempSync(join(tmpdir(),'dca-cli-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const journal = join(dir,'live.jsonl'), marker = randomUUID();
  const env = {GATEIO_API_KEY:randomUUID(), GATEIO_API_SECRET:marker};
  const args = [...base,'--live','--format','json'];
  assert.equal(cli('run',args,{GATEIO_API_KEY:''}).status,1);
  const blocked = cli('run',[...args,'--max-order-notional','1'],env);
  assert.equal(blocked.status,1);
  assert.equal(JSON.parse(blocked.stdout).capBlockedRuns,1);
  const run = cli('run',[...args,'--journal',journal,'--cancel-on-exit'],env);
  assert.equal(run.status,0,run.stderr);
  assert.equal(JSON.parse(run.stdout).lastEvent,'canceled');
  assert(!(run.stdout + run.stderr + readFileSync(journal,'utf8')).includes(marker));
});

test('README fixture examples reproduce the published bytes', t => {
  const dir = mkdtempSync(join(tmpdir(),'dca-readme-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const readme = readFileSync(new URL('../README.md',import.meta.url),'utf8');
  const examples = [...readme.matchAll(/```sh\nnpx dca-order-scheduler (.+)\n```\n\n```text\n([\s\S]*?)```/g)];
  assert.equal(examples.length,3);
  for (const [,command,expected] of examples) {
    const run = spawnSync(process.execPath,['--import',new URL('./offline.mjs',import.meta.url).href,
      fileURLToPath(new URL('../dist/cli.js',import.meta.url)),...command.split(' ')],{cwd:dir,encoding:'utf8'});
    assert.equal(run.status,0,run.stderr);
    assert.equal(run.stdout,expected);
  }
});
