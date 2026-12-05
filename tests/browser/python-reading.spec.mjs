import {test,expect} from '@playwright/test';

test('optional Python reading guide is linked from first code-first lesson and does not load the runtime',async({page})=>{
  const manifest=await (await page.request.get('course.json')).json();
  const first=manifest.chapters.flatMap(chapter=>chapter.lessons).find(lesson=>lesson.activity==='python');
  expect(first).toBeTruthy();
  const requests=[];
  page.context().on('request',request=>requests.push(request.url()));
  await page.goto('lessons/'+first.id+'/');
  await page.getByRole('link',{name:'Read this Python',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Read this Python',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Functions, indentation and return'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'NumPy masks: choose from permitted actions'})).toBeVisible();
  const example=page.getByRole('region',{name:'Print, assertions and a complete tiny program'});
  await expect(example).toContainText('def best_value(values, allowed):');
  await expect(example).toContainText('assert np.isclose(answer, 0.8)');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  expect(requests.filter(url=>url.includes('/assets/python-runtime/')||url.includes('/assets/python-worker.mjs'))).toEqual([]);
  await page.getByRole('link',{name:'Return to the first Python lesson'}).click();
  await expect(page.getByRole('heading',{name:first.title,exact:true})).toBeVisible();
  await expect(page.locator('#python-output')).toHaveText('');
  await expect(page.getByRole('button',{name:'Run code',exact:true})).toBeEnabled();
  await page.goto('reference/');
  await expect(page.getByRole('link',{name:'Read this Python',exact:true})).toBeVisible();
});
