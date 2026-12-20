// Which version of jobhunt this build is: the local app (talks to the server on this computer) or
// the web version (`vite build --mode web`: offers from the nightly files, personal data in the browser).
export const WEB = import.meta.env.MODE === 'web'
