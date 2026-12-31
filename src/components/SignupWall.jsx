import { useEffect, useRef } from 'react'
import { useAccess, closeWall } from '../utils/access.js'
import { goToWorkshopSignup, LOGIN_URL } from '../utils/workshopLogin.js'
import { trackEvent } from '../utils/utmTracking.js'
import { useOverlay } from './ui/overlay.js'
import { Z } from './ui/zIndex.js'
import Sheet from './ui/Sheet.jsx'

// "Make an account" card (rules: utils/access.js). Over a trial or shared robot it
// can be closed, to keep looking at the robot; what it guards stays locked. With
// `full` it is the whole page: the editor behind it was never loaded.
const TEXT = {
  run:   ['Sign up to run it again', 'It’s free. You can run any robot and build your own.'],
  robot: ['Sign up to open more robots', 'It’s free. You can run and change all of them.'],
  build: ['Sign up to build', 'It’s free. Add parts, change robots and save your work.'],
  full:  ['Sign up to use Constructa', 'It’s free. Already have robots here? Log in and open them from your dashboard.'],
}

export default function SignupWall({ full = false }) {
  const wall = useAccess((s) => s.wall)
  const why = full ? 'full' : wall
  const main = useRef(null)
  useOverlay('signup-wall', !!why)

  useEffect(() => {
    if (!why) return
    trackEvent('signup_wall', { why })
    main.current?.focus()
  }, [why])

  if (!why) return null
  const [title, text] = TEXT[why] ?? TEXT.build
  return (
    <Sheet title={title} text={text} z={Z.modal + 20} solid={full} onClose={full ? undefined : closeWall}
      data-testid="signup-wall" data-why={why}
      foot={<>
        <a className="pop-btn" href={LOGIN_URL}>Log in</a>
        <button ref={main} type="button" className="pop-btn pop-btn-primary" onClick={goToWorkshopSignup}>Sign up free</button>
      </>} />
  )
}
