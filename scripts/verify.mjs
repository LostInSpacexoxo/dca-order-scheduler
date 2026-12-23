import { execFileSync } from 'node:child_process';
import { accessSync, constants, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'dca-package-'));
const env = {...process.env, npm_config_offline:'true', npm_config_audit:'false', npm_config_fund:'false',
  npm_config_update_notifier:'false', GIT_ALLOW_PROTOCOL:'file', GIT_TERMINAL_PROMPT:'0'};
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, {cwd,env,encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim();
const npm = (...args) => run(process.execPath,[process.env.npm_execpath,...args]);
try {
  const cache = npm('config','get','cache');
  try { accessSync(cache, constants.W_OK); }
  catch {
    // npm needs a writable content cache even for an offline pack or git prepare.
    env.npm_config_cache = join(temp,'cache');
    cpSync(join(cache,'_cacache'),join(env.npm_config_cache,'_cacache'),
      {recursive:true, mode:constants.COPYFILE_FICLONE});
  }
  const sha = run('git',['rev-parse','HEAD']);
  const packed = npm('pack','--silent','--offline','--pack-destination',temp).split('\n').at(-1);
  const installs = {tarball: join(temp,packed), git: 'git+' + pathToFileURL(root).href + '#' + sha};
  for (const [kind,source] of Object.entries(installs)) {
    const cwd = join(temp,kind);
    mkdirSync(cwd);
    writeFileSync(join(cwd,'package.json'),JSON.stringify({name:'dca-smoke',version:'1.0.0',private:true,type:'module'}));
    run(process.execPath,[process.env.npm_execpath,'install','--offline','--no-audit','--no-fund',source],cwd);
    const cli = join(cwd,'node_modules','.bin','dca-order-scheduler');
    const args = ['plan','--fixture','--exchange','gateio','--market','spot','--symbol','BTC/USDT','--side','buy',
      '--quote-amount','50','--interval','1h','--runs','1','--format','json'];
    const output = process.platform === 'win32' ?
      run(process.execPath,[process.env.npm_execpath,'exec','--offline','--','dca-order-scheduler',...args],cwd) : run(cli,args,cwd);
    const plan = JSON.parse(output);
    assert.equal(plan.notional,'49.7502');
    run(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict';
      import {planDca,runDcaSchedule,fetchVenueContext,cancelManagedOrders} from 'dca-order-scheduler';
      for (const f of [planDca,runDcaSchedule,fetchVenueContext,cancelManagedOrders]) assert.equal(typeof f,'function');
      const p = await planDca({exchange:'gateio',market:'spot',symbol:'BTC/USDT',side:'buy',quoteAmount:'50',interval:'1h',runs:1,fixture:true});
      assert.equal(p.price,'29970');
    `],cwd);
    console.log(`${kind} install, CLI and ESM import passed`);
  }
} finally { rmSync(temp,{recursive:true,force:true}); }
