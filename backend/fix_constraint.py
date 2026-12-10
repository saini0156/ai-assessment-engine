from app.database import engine
from sqlalchemy import text

# Drop and recreate the check constraint with user_manager
with engine.begin() as conn:
    # Drop existing constraint
    conn.execute(text("ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_role"))
    # Add new constraint with user_manager
    conn.execute(text("ALTER TABLE users ADD CONSTRAINT ck_users_role CHECK (role IN ('admin', 'user_manager', 'student'))"))
    print('Check constraint updated successfully!')