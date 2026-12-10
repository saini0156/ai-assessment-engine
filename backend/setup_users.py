import requests
from app.database import SessionLocal
from app.models.user import User
from app.services.auth_service import hash_password
from datetime import datetime, timezone
import uuid

db = SessionLocal()
try:
    # Update admin role
    admin_user = db.query(User).filter(User.email == 'admin@test.com').first()
    if admin_user:
        admin_user.role = 'admin'
        db.commit()
        print(f'Set admin@test.com to admin role')
    
    # Create/update manager
    manager_user = db.query(User).filter(User.email == 'manager@test.com').first()
    if not manager_user:
        manager_user = User(
            id=str(uuid.uuid4()),
            full_name='Manager User',
            email='manager@test.com',
            hashed_password=hash_password('ManagerPass123!'),
            role='user_manager',
            is_active=True,
            created_at=datetime.now(timezone.utc),
        )
        db.add(manager_user)
        db.commit()
        print(f'Created manager@test.com with user_manager role')
    else:
        manager_user.role = 'user_manager'
        db.commit()
        print(f'Set manager@test.com to user_manager role')
    
    # Create student
    student_user = db.query(User).filter(User.email == 'student@test.com').first()
    if not student_user:
        student_user = User(
            id=str(uuid.uuid4()),
            full_name='Student User',
            email='student@test.com',
            hashed_password=hash_password('StudentPass123!'),
            role='student',
            is_active=True,
            created_at=datetime.now(timezone.utc),
        )
        db.add(student_user)
        db.commit()
        print(f'Created student@test.com with student role')
    else:
        student_user.role = 'student'
        db.commit()
        print(f'Set student@test.com to student role')
        
finally:
    db.close()

print('Database setup complete!')