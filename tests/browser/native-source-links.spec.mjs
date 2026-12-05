import {test,expect} from '@playwright/test';

test('conceptual visual lessons expose the actual C model and browser worker without a code dashboard',async({page})=>{
  for(const [slug,source,token] of [
    ['choose-observe-repeat','study.c','rl_step'],
    ['one-delivery-step','study.c','rl_step'],
    ['sample-uncertain-feedback','study.c','rl_step'],
    ['reward-is-a-proxy','control.c','rl_room_step'],
  ]){
    await page.goto('lessons/'+slug+'/');
    if(slug!=='reward-is-a-proxy'){
      // Python is now the lesson experiment; the original visual source links
      // and workbench remain reachable through the native inspector.
      await page.getByRole('link',{name:'Open the native visual inspector',exact:true}).click();
      await expect(page).toHaveURL(new RegExp('/inspectors/'+slug+'/$'));
    }
    const jump=page.getByRole('link',{name:'Jump to experiment',exact:true});
    await expect(jump).toBeVisible();
    await jump.click();
    expect(new URL(page.url()).hash).toBe('#experiment');
    await expect(page.locator('#reset')).toBeEnabled();
    await expect(page.getByText('Visual model: C compiled to WebAssembly',{exact:false})).toBeVisible();
    const model=page.getByRole('link',{name:'C model source',exact:true});
    const href=await model.getAttribute('href');
    expect(href).toBe('../../source/'+source);
    const actual=await page.request.get(new URL(href,page.url()).href);
    expect(actual.ok()).toBeTruthy();expect(await actual.text()).toContain(token);
    const worker=page.getByRole('link',{name:'Browser worker source',exact:true});
    const workerResponse=await page.request.get(new URL(await worker.getAttribute('href'),page.url()).href);
    expect(workerResponse.ok()).toBeTruthy();expect(await workerResponse.text()).toContain('WebAssembly');
    expect(await page.locator('#python-experiment').count()).toBe(0);
    expect(await page.locator('#timeline tbody tr').count()).toBe(0);
  }
});

test('Playground source link follows the selected actual visual model',async({page})=>{
  await page.goto('playground/');
  const environment=page.locator('#environment'),source=page.getByRole('link',{name:'C model source',exact:true});
  await expect(environment).toBeEnabled();
  for(const [model,file] of [['study-v1','study.c'],['bandit-study-v1','bandit.c'],['energy-mdp-v1','mdp.c'],['moisture-tokens-v1','control.c']]){
    await environment.selectOption(model);
    await expect(source).toHaveAttribute('href','../source/'+file);
  }
});
