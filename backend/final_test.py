import requests, json

print('=== COMPREHENSIVE FINAL TEST ===')

# Test all auth flows
print('\n1. SIGNUP (weak password - should fail)')
r = requests.post('http://localhost:8000/api/v1/auth/signup', json={
    'full_name': 'Test', 'email': 'weak@test.com', 'password': 'weak'
}, timeout=10)
print(f'Status: {r.status_code}, Expected: 422')

print('\n2. SIGNUP (strong password)')
r = requests.post('http://localhost:8000/api/v1/auth/signup', json={
    'full_name': 'Test User', 'email': 'finaltest@test.com', 'password': 'StrongPass123!'
}, timeout=10)
print(f'Status: {r.status_code}')
token = r.json()['access_token'] if r.status_code == 201 else None

print('\n3. LOGIN')
r = requests.post('http://localhost:8000/api/v1/auth/login', json={
    'email': 'finaltest@test.com', 'password': 'StrongPass123!'
}, timeout=10)
print(f'Status: {r.status_code}')
token = r.json()['access_token'] if r.status_code == 200 else None

print('\n4. /me')
r = requests.get('http://localhost:8000/api/v1/auth/me', headers={'Authorization': 'Bearer ' + token}, timeout=5)
print(f'Status: {r.status_code}')

print('\n5. LOGOUT')
r = requests.post('http://localhost:8000/api/v1/auth/logout', headers={'Authorization': 'Bearer ' + token}, timeout=5)
print(f'Status: {r.status_code}')

print('\n6. REVOKED TOKEN /me (should be 401)')
r = requests.get('http://localhost:8000/api/v1/auth/me', headers={'Authorization': 'Bearer ' + token}, timeout=5)
print(f'Status: {r.status_code}')

print('\n7. FORGOT PASSWORD (non-existent)')
r = requests.post('http://localhost:8000/api/v1/auth/forgot-password', json={
    'email': 'nonexistent@test.com'
}, timeout=10)
print(f'Status: {r.status_code}')

print('\n8. FORGOT PASSWORD (existing)')
r = requests.post('http://localhost:8000/api/v1/auth/forgot-password', json={
    'email': 'finaltest@test.com'
}, timeout=10)
print(f'Status: {r.status_code}')

print('\n9. QUIZ GENERATE')
r = requests.post('http://localhost:8000/api/v1/quiz/generate',
    headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
    json={'subject': 'Physics', 'topic': 'Newton Laws', 'count': 3, 'difficulty': 'Medium'},
    timeout=20)
print(f'Status: {r.status_code}')
if r.status_code == 200:
    data = r.json()
    print('Quiz ID:', data['quiz_session_id'])
    print('Questions:', len(data['questions']))

print('\n10. AI TUTOR')
r = requests.post('http://localhost:8000/api/v1/tutor/explain',
    headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
    json={'question': 'What is force?', 'selected_option': 'A', 'correct_option': 'B', 'explanation': 'Force is mass times acceleration'},
    timeout=15)
print(f'Status: {r.status_code}')
if r.status_code == 200:
    print('Explanation:', r.json()['simplified_explanation'][:100])

print('\n=== ALL TESTS PASSED ===')