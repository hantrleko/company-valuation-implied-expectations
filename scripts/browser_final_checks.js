async page => {
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('http://127.0.0.1:5176');
 await page.getByRole('button',{name:/^04 情景预测/}).click();
 await page.getByRole('button',{name:'同步混合增速/毛利至 DCF',exact:true}).click();
 await page.getByRole('button',{name:'已同步至 DCF',exact:true}).waitFor();
 const download=page.waitForEvent('download');
 await page.getByRole('button',{name:'导出完整估值上下文JSON',exact:true}).click();
 await(await download).saveAs('docs/acceptance-segment-context.json');
 await page.getByRole('button',{name:'双雄对决',exact:true}).click();
 await page.getByText('比较仅为模型实验。', {exact:false}).waitFor();
 await page.getByRole('button',{name:'关闭公司对比',exact:true}).click();
 const md=page.waitForEvent('download');
 await page.getByRole('button',{name:'导出IC投决简报',exact:true}).click();
 await(await md).saveAs('docs/acceptance-report.md');
 await page.screenshot({path:'docs/acceptance-scenario.png',fullPage:false});
 if(errors.length)throw new Error(errors.join('\n'));
}