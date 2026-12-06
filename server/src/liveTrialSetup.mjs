export async function setupLiveTrial({ origin, cookies }) {
  if (origin !== 'https://trymesa.online' || !cookies) throw new Error('A verified Mesa trial session is required.');
  async function api(path, method = 'GET', body) {
    const res = await fetch(origin + '/api' + path, {
      method, headers: { origin, cookie: cookies, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000)
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(`${method} ${path} returned ${res.status} (${payload.error?.code ?? 'unknown'})`);
    return payload;
  }

  const identity = await api('/auth/me');
  if (!identity.restaurant?.name?.startsWith('Mesa QA Load Test Restaurant')) {
    throw new Error('Setup is restricted to the dedicated Mesa QA restaurant.');
  }
  await api('/restaurant/settings', 'PATCH', {
    showNutritionOnMenu: true, showServingSizeOnMenu: true, enableDishReviews: true, upiPaymentsEnabled: false
  });
  const { category } = await api('/categories', 'POST', { name: 'QA menu', description: 'Synthetic dishes for the live trial' });
  for (let i = 1; i <= 50; i++) {
    await api('/menu', 'POST', {
      categoryId: category._id, name: `QA Dish ${i}`, ean: `QA-DISH-${i}`,
      pricePaise: 15000 + 100 * i, servingLabel: '250 g',
      nutrition: { caloriesKcal: 300 + i, proteinG: 18, carbsG: 35, fatG: 12 }
    });
  }
  console.log('Created 50 live QA dishes.');
  for (let i = 1; i <= 50; i++) {
    const capacity = i <= 48 ? [2, 4, 6][(i - 1) % 3] : 4;
    const { table } = await api('/tables', 'POST', { label: `QA Table ${i}`, capacity });
    await api(`/tables/${table.id}/qr`, 'POST');
  }
  console.log('Created 50 live QA tables and generated their QR codes.');
}
