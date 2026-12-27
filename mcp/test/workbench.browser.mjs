// Run against a local Chrome or Edge installation. No external agent account or network required.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {demonstration} from '../dist/mcp/src/marks/demo.js';
import {serve} from '../dist/mcp/src/marks/http.js';
import {session} from '../dist/mcp/src/marks/model.js';

const output=fileURLToPath(new URL('../../output/playwright/',import.meta.url));
mkdirSync(output,{recursive:true});
const browser=await chromium.launch({
    channel:process.env.MARKS_BROWSER||(process.platform==='win32'?'msedge':'chrome'),
    headless:true
});
try{
    for(const [lang,theme,width] of [['zh','light',1360],['en','dark',1360],['zh','dark',390],['en','light',720]]){
        const demo=await demonstration(lang);
        const {marks}=demo;
        const board=await serve(marks,0,true);
        const chinese=lang==='zh';
        const t=(cn,en)=>chinese?cn:en;
        const page=await browser.newPage({viewport:{width,height:width<760?844:1050},locale:t('zh-CN','en-US'),colorScheme:theme});
        page.setDefaultTimeout(4500);
        const problems=[];
        page.on('pageerror',error=>problems.push(error.message));
        page.on('console',entry=>{if(entry.type()==='error')problems.push(entry.text())});
        const file='src/payment.ts',path=join(marks.root,file),source=readFileSync(path);
        const q=s=>page.locator(s);
        const click=label=>page.getByRole('button',{name:label,exact:true}).click();
        const expectText=async(s,value)=>q(s).getByText(value,{exact:false}).first().waitFor();
        const checkWidth=async()=>{
            const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll('html,header,main,.board,#items,#detail,dialog[open],.source,.event,.controls,.toolbar,.picks'))
                .filter(node=>node.clientWidth&&node.scrollWidth>node.clientWidth+1).map(n=>[n.tagName,n.className,n.clientWidth,n.scrollWidth]));
            assert.deepEqual(overflow,[],'Do not clip controls on narrow screens.');
        };
        try{
            await page.goto(board.url);
            await q('.entry').first().waitFor();
            assert.equal(page.url(),new URL(board.url).origin+'/');
            assert.equal(await q('.entry').count(),4);
            await checkWidth();
            if(width<760)await q('.entry').first().click();
            await expectText('#detail','demo-pay-7F2A');
            await expectText('#detail','src/payment.ts:3:1');
            await expectText('#detail',t('已自动定位','Relocated'));
            await checkWidth();
            await page.screenshot({path:join(output,'marks-'+t('cn','en')+(width<760?'-narrow':'')+'.png'),fullPage:true});
            if(width<760)await q('#back').click();
            await q('#search').fill('demo-review-A831');
            await page.waitForFunction(()=>document.querySelectorAll('.entry').length===3);
            await q('#search').fill('');
            await page.waitForFunction(()=>document.querySelectorAll('.entry').length===4);
            await q('#kind').selectOption('critical');
            await page.waitForFunction(()=>document.querySelectorAll('.entry').length===1);
            await q('#kind').selectOption('');
            await page.waitForFunction(()=>document.querySelectorAll('.entry').length===4);
            await q('#settingsOpen').click();
            await q('#form select').first().selectOption('custom');
            await q('#form .choice input').first().check();
            await checkWidth();
            await q('#form .primary').click();
            await expectText('#policyShortcut',t('自定义','Custom'));
            assert.deepEqual(marks.store.policy().workspace,{mode:'custom',kinds:['uncertain']});
            const actor=session('Test fixture',{});
            const request={action:'create',input:{file,line:4,kind:'critical',reason:'Review failure path',verification:'Replay test'}};
            const pending=await marks.request(actor,'mcp',request,'queue');
            assert.equal(pending.status,'approval_required');
            await q('#grantOpen').click();
            await expectText('dialog','Review failure path');
            await q('.pending .primary').click();
            await q('dialog').waitFor({state:'hidden'});
            assert.equal((await marks.request(actor,'mcp',request)).status,'created');
            await q('#createOpen').click();
            const reason='Review <b>refund</b>';
            await q('#form input').first().fill(file);
            await q('#form input').last().fill('8');
            await q('#form textarea').first().fill(reason);
            await q('#form textarea').last().fill('Compare totals');
            await checkWidth();
            await q('#form .primary').click();
            await expectText('#detail',reason);
            assert.equal(await q('#detail h2 b').count(),0,'render user text literally');
            await click(t('接纳为 TODO','Accept as TODO'));
            await q('dialog input').fill('release-team');
            await q('dialog .primary').click();
            await expectText('#detail','release-team');
            await q('#detail .toolbar').first().getByRole('button',{name:t('确认解决','Resolve'),exact:true}).click();
            await q('#form textarea').fill('Recorded result');
            await q('#form .primary').click();
            await expectText('#detail','Recorded result');
            await checkWidth();
            await click(t('删除本地记录','Delete local record'));
            await q('#form .primary').click();
            await q('dialog').waitFor({state:'hidden'});
            assert.equal(marks.list({search:reason}).total,0);
            assert.deepEqual(readFileSync(path),source);
            assert.deepEqual(problems,[]);
            console.log(lang,theme,width,'layout, search, policy, approval, manual review and removal passed');
        }catch(e){
            console.error('Browser errors',problems);
            throw e;
        }finally{
            await page.close();board.close();marks.close();demo.cleanup();
        }
    }
}finally{await browser.close()}
