// AS Run : configuration. La clé "anon" de Supabase est publique par conception :
// la sécurité repose sur les règles RLS. Base commune AS Coaching (projet aslift).
window.RQ_CONFIG = {
  SUPABASE_URL: 'https://tmjjmqetrmbevdljfhfh.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRtamptcWV0cm1iZXZkbGpmaGZoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1MzEyNjUsImV4cCI6MjExMzEwNzI2NX0.aKVOQ64LNFpuu1j3VDqEXZkZm7SsH7IpUiVHHopY5FU',
  STRAVA_CLIENT_ID: '',      // Client ID de ton application Strava (à remplir après l'avoir créée)
  GARMIN_CLIENT_ID: '',      // Consumer Key Garmin Connect Developer Program
  VAPID_PUBLIC_KEY: '',      // clé publique des rappels (node deploy/cles-rappels.mjs)
  GOOGLE_LOGIN: false
};
