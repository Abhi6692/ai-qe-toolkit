import { expect, test } from '@playwright/test';

// Three of these tests fail on purpose: each one hits a bug planted in app/.
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email').fill('asha@example.com');
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Sign in' }).click();
});

test('SAVE10 takes 10% off the total', async ({ page }) => {
  await page.getByLabel('Coupon').fill('SAVE10');
  await page.getByRole('button', { name: 'Apply coupon' }).click();
  await expect(page.getByTestId('total')).toHaveText('₹225');
});

test('places an order for a pincode that starts with 0', async ({ page }) => {
  await test.step('Enter delivery details', async () => {
    await page.getByLabel('Pincode').fill('011001');
  });
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('status')).toHaveText(/Order .+ placed/);
});

test('saves the cart for later', async ({ page }) => {
  await page.getByRole('button', { name: 'Save for later' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved');
});

test('places an order for a Pune pincode', async ({ page }) => {
  await page.getByLabel('Pincode').fill('411001');
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('status')).toHaveText('Order A1001 placed');
});
