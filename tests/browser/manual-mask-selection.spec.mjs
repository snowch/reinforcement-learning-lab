import {test,expect} from '@playwright/test';

test('masked manual selection survives fresh preparation without implicitly choosing during a live run',async({page})=>{
  await page.goto('playground/');
  const field=id=>page.locator('#'+id),action=field('action');
  await expect(field('reset')).toBeEnabled();
  await field('environment').selectOption('detour-route-v1');
  await field('mode').selectOption('manual');
  const rows=field('timeline').locator('tbody tr');
  async function prepare(){
    await field('prepare').click();
    await expect(field('run-status')).toContainText('Prepared');
    await expect(field('steps-value')).toHaveText('0');
    await expect(rows).toHaveCount(0);
    await expect(field('step')).toBeEnabled();
  }
  async function resetAndPrepare(){
    await field('reset').click();
    await expect(field('step')).toBeDisabled();
    await prepare();
  }
  await prepare();
  await action.selectOption('1'); // explicitly choose Detour
  await field('run').click();
  await expect(field('run-status')).toContainText('Selected action unavailable');
  await expect(rows).toHaveCount(1);
  await expect(action).toHaveValue('');
  await expect(action.locator('option[value="1"]')).toBeDisabled();
  await expect(field('step')).toBeDisabled();
  await expect(field('run')).toBeDisabled();
  // Even after two nominal scheduling intervals, no automatic replacement
  // decision is generated when the selected action becomes unavailable.
  await page.waitForTimeout(200);
  await expect(rows).toHaveCount(1);

  await resetAndPrepare();
  await expect(action).toHaveValue('1');
  await field('step').click();
  await expect(field('run-status')).toContainText('Selected action unavailable');
  await action.selectOption('0');
  await field('step').click();
  await expect(field('run-status')).toContainText('Complete');
  await expect(rows).toHaveCount(2);
  await expect(action).toHaveValue('');

  await resetAndPrepare();
  await expect(action).toHaveValue('0');

  // A fresh initial state may allow only Wait. Select a valid visible
  // starting choice, but neither preparation nor the fallback takes a step.
  await field('environment').selectOption('moisture-tokens-v1');
  await field('mode').selectOption('manual');
  await field('initial-energy').selectOption('0');
  await prepare();
  await expect(action).toHaveValue('1');
  await expect(action.locator('option[value="0"]')).toBeDisabled();
  await expect(field('mask-help')).toContainText('no decision has been made');
  await field('step').click();
  await expect(field('run-status')).toContainText('Ready');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Wait');
  await resetAndPrepare();
  await expect(action).toHaveValue('1');
});
