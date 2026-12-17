# MediMate - Smart Medicine Reminder

## Features
- Patient registration and login
- Multiple time slots per medicine
- Manufacturing and expiry date tracking
- Reminders, calendar export, refill prediction
- Weekly adherence report
- Caregiver view with permission, emergency profile
- English, Hindi and Marathi

## Tech used
HTML, CSS, JavaScript, Node.js, MongoDB

## How to run
1. Install Node.js (version 22 or newer) and MongoDB Community Server with Compass.
2. In this folder run `npm install`
3. Run `npm start`
4. Open http://localhost:3000

For MongoDB Atlas, create a file named `.env` containing
`MONGO_URI=your_connection_string`. Never upload this file.

## Database (name: medimate)
- `users`: name, age, email, hashed password
- `patientdata`: medicines, dose history, profile, settings
- `sessions`: login sessions

## Limitations
- Built for demonstration; use HTTPS before real use.
- Caregiver alerts are sent by pressing the WhatsApp button.
