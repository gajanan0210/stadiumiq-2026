const request = require('supertest');
const app = require('./server');
const fs = require('fs');
const path = require('path');

describe('StadiumIQ 2026 Operations Platform API Tests', () => {
  
  test('GET /api/health returns operational status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('status', 'operational');
    expect(res.body).toHaveProperty('service', 'StadiumIQ 2026');
    expect(res.body.endpoints).toContain('/api/cache-status');
  });

  test('GET /api/cache-status returns cache configurations', async () => {
    const res = await request(app).get('/api/cache-status');
    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('dashboard');
    expect(res.body).toHaveProperty('weather');
    expect(res.body.config).toHaveProperty('dashboardTTL');
  });

  test('GET /api/weather serves MetLife weather successfully', async () => {
    const res = await request(app).get('/api/weather?venue=metlife');
    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('temperature');
    expect(res.body).toHaveProperty('description');
    expect(res.body).toHaveProperty('venue');
  });

  test('GET /api/dashboard retrieves match data', async () => {
    const res = await request(app).get('/api/dashboard');
    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('liveMatch');
    expect(res.body).toHaveProperty('stats');
    expect(res.body).toHaveProperty('todaysMatches');
  });

  test('POST /api/chat returns 400 for empty messages', async () => {
    const res = await request(app)
      .post('/api/chat')
      .send({ message: '', language: 'English' });
    expect(res.statusCode).toEqual(400);
    expect(res.body).toHaveProperty('error', 'Message is required');
  });

  test('POST /api/navigate returns 400 if start or end point is missing', async () => {
    const res = await request(app)
      .post('/api/navigate')
      .send({ from: '', to: 'Section 104' });
    expect(res.statusCode).toEqual(400);
    expect(res.body).toHaveProperty('error', 'From and To locations are required');
  });

  test('POST /api/operations returns 400 if incident metadata is missing', async () => {
    const res = await request(app)
      .post('/api/operations')
      .send({ location: 'Gate A' });
    expect(res.statusCode).toEqual(400);
    expect(res.body).toHaveProperty('error', 'Incident and location are required');
  });

  test('POST /api/volunteer-brief returns 400 if role or zone is missing', async () => {
    const res = await request(app)
      .post('/api/volunteer-brief')
      .send({ role: '' });
    expect(res.statusCode).toEqual(400);
    expect(res.body).toHaveProperty('error', 'Role and zone are required');
  });
});
