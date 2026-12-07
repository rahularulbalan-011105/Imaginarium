// Robot tutorial steps (RobotTutorial.jsx). Shown when a robot card on the
// landing page opens a starter robot. Each step waits for the user to really do
// it; nothing advances on a timer except the 10-second watch.
//
//   targets   data-tour anchors to spotlight, first visible one wins
//   clip      data-tour anchor whose box the spotlight is cut to (scroll areas)
//   hint      what the arrow at the target means (read out by screen readers)
//   arrow     'scroll': a down arrow inside the target (scroll it) instead of one at it
//   {robot}   replaced with the name of the robot on screen
// Pure data — the behaviour for each id lives in RobotTutorial.jsx.

export const WATCH_SECONDS = 10

export const ROBOT_TUTORIAL_STEPS = [
  { id: 'simulate', targets: ['simulate-header'],
    title: 'Run your robot', hint: 'Click Simulate to run your {robot}',
    text: 'This is your {robot}. Click Simulate to run it with real physics.' },
  { id: 'watch', targets: [],
    title: 'Watch it move',
    text: 'The simulation is running. Watch your {robot} for a few seconds.' },
  { id: 'stop', targets: ['sim-exit', 'simulate-header'],
    title: 'Stop the simulation', hint: 'Click here to stop the simulation',
    text: 'Nice! Click Stop simulation to go back to building.' },
  { id: 'design', targets: ['panel'],
    title: 'The Design panel', hint: 'Scroll down to Starter projects', arrow: 'scroll',
    text: 'Shapes, parts and ready-made robots live here. Scroll down in this panel to Starter projects.' },
  { id: 'pick', targets: ['starter-projects'], clip: 'panel',
    title: 'Pick a robot', hint: 'Click a robot to open it',
    text: 'These are starter projects. Click any robot to open it.' },
  { id: 'login', targets: [],
    title: 'Save it to your workshop',
    text: 'Your {robot} is open. Log in to Workshop Access to save your robots and pick up where you left off.' },
]
