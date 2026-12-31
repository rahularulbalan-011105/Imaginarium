// The code block of each electronics kit (format: src/utils/kitSketch.js).
// Every name starts with the block's prefix and nothing uses delay().
export const SKETCHES = {
  gate: {
    prefix: 'gate', title: 'Gate barrier: opens when a car comes, closes when it has gone', includes: ['Servo.h'], helpers: ['stepTowards', 'distanceFrom'],
    body: `const int GATE_SERVO = 3;
const int GATE_TRIG = 2;
const int GATE_ECHO = 4;
const int GATE_CLOSED = 90;     // arm flat across the road
const int GATE_OPEN = 170;      // arm pointing up
const int GATE_NEAR = 14;       // a car closer than this (cm) opens the gate

Servo gateServo;
int gateAngle = GATE_CLOSED;
int gateTarget = GATE_CLOSED;
unsigned long gateLastCar = 0;

void gateSetup() {
  pinMode(GATE_TRIG, OUTPUT);
  pinMode(GATE_ECHO, INPUT);
  gateServo.attach(GATE_SERVO);
}

void gateLoop() {
  if (distanceFrom(GATE_TRIG, GATE_ECHO) < GATE_NEAR) {
    if (gateTarget == GATE_CLOSED) Serial.println("Car! Gate opens");
    gateTarget = GATE_OPEN;
    gateLastCar = millis();
  } else if (gateTarget == GATE_OPEN && millis() - gateLastCar > 1500) {
    Serial.println("Clear. Gate closes");
    gateTarget = GATE_CLOSED;
  }
  gateAngle = stepTowards(gateAngle, gateTarget);
  gateServo.write(gateAngle);
}`,
  },
  mouth: {
    prefix: 'mouth', title: 'Hungry mouth: opens wide when food comes near, then chomps', includes: ['Servo.h'], helpers: ['stepTowards', 'distanceFrom'],
    body: `const int MOUTH_SERVO = 5;
const int MOUTH_TRIG = 7;
const int MOUTH_ECHO = 8;
const int MOUTH_SHUT = 90;
const int MOUTH_WIDE = 145;
const int MOUTH_NEAR = 12;      // food closer than this (cm) opens the mouth

Servo mouthServo;
int mouthAngle = MOUTH_SHUT;
int mouthTarget = MOUTH_SHUT;
int mouthStep = 0;              // 0 waiting, 1 open wide, 2 to 8 chomping, 9 full
unsigned long mouthOpened = 0;

void mouthSetup() {
  pinMode(MOUTH_TRIG, OUTPUT);
  pinMode(MOUTH_ECHO, INPUT);
  mouthServo.attach(MOUTH_SERVO);
}

void mouthLoop() {
  bool food = distanceFrom(MOUTH_TRIG, MOUTH_ECHO) < MOUTH_NEAR;
  if (mouthStep == 0 && food) {
    Serial.println("Food! Open wide");
    mouthTarget = MOUTH_WIDE;
    mouthOpened = millis();
    mouthStep = 1;
  } else if (mouthStep == 1 && millis() - mouthOpened > 2500) {
    mouthTarget = MOUTH_SHUT;
    mouthStep = 2;
  } else if (mouthStep >= 2 && mouthStep < 8 && mouthAngle == mouthTarget) {
    if (mouthTarget == MOUTH_SHUT) mouthTarget = MOUTH_SHUT + 20;
    else mouthTarget = MOUTH_SHUT;
    mouthStep = mouthStep + 1;
  } else if (mouthStep == 8 && mouthAngle == mouthTarget) {
    Serial.println("Yum!");
    mouthStep = 9;
  } else if (mouthStep == 9 && !food) {
    mouthStep = 0;              // food taken away: ready for more
  }
  mouthAngle = stepTowards(mouthAngle, mouthTarget);
  mouthServo.write(mouthAngle);
}`,
  },
  presser: {
    prefix: 'presser', title: 'Hand-sensing presser: put a hand in front and it presses the pump once', includes: ['Servo.h'], helpers: ['stepTowards'],
    body: `const int PRESSER_SERVO = 6;
const int PRESSER_SENSOR = 12;
const int PRESSER_SEES = HIGH;  // many real IR modules say LOW when they see a hand
const int PRESSER_UP = 115;
const int PRESSER_DOWN = 75;    // pad pushes on the pump

Servo presserServo;
int presserAngle = PRESSER_UP;
int presserTarget = PRESSER_UP;
int presserStep = 0;            // 0 waiting, 1 pressing, 2 done for this hand
unsigned long presserStarted = 0;

void presserSetup() {
  pinMode(PRESSER_SENSOR, INPUT);
  presserServo.attach(PRESSER_SERVO);
}

void presserLoop() {
  bool hand = digitalRead(PRESSER_SENSOR) == PRESSER_SEES;
  if (presserStep == 0 && hand) {
    Serial.println("Hand! Press");
    presserTarget = PRESSER_DOWN;
    presserStarted = millis();
    presserStep = 1;
  } else if (presserStep == 1 && presserAngle == PRESSER_DOWN && millis() - presserStarted > 900) {
    presserTarget = PRESSER_UP;
    presserStep = 2;
  } else if (presserStep == 2 && !hand && presserAngle == PRESSER_UP) {
    presserStep = 0;            // hand taken away: ready for another go
  }
  presserAngle = stepTowards(presserAngle, presserTarget);
  presserServo.write(presserAngle);
}`,
  },
  face: {
    prefix: 'face', title: 'Turning face: looks left and right, and changes its expression',
    includes: ['Servo.h', 'Wire.h', 'Adafruit_GFX.h', 'Adafruit_SSD1306.h'], helpers: ['stepTowards'],
    body: `const int FACE_SERVO = 9;

Adafruit_SSD1306 faceScreen(128, 64, &Wire, -1);
Servo faceServo;
int faceAngle = 90;
int faceTarget = 90;
int faceStep = 0;
unsigned long faceNext = 0;     // when the next move starts

// Draw a face: two eyes and a mouth.
void faceShow(String eyes, String mouth) {
  faceScreen.clearDisplay();
  faceScreen.setTextSize(3);
  faceScreen.setTextColor(WHITE);
  faceScreen.setCursor(20, 5);
  faceScreen.println(eyes);
  faceScreen.println(mouth);
  faceScreen.display();
}

void faceSetup() {
  faceScreen.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  faceServo.attach(FACE_SERVO);
}

void faceLoop() {
  if (millis() >= faceNext) {
    if (faceStep == 0) {
      Serial.println("Hello!");
      faceShow("O   O", "\\\\___/");   // happy
      faceNext = millis() + 1200;
    } else if (faceStep == 1) {
      faceShow("-   -", "\\\\___/");   // blink
      faceNext = millis() + 200;
    } else if (faceStep == 2) {
      Serial.println("Look left");
      faceShow("o   o", " --- ");     // curious
      faceTarget = 140;
      faceNext = millis() + 1200;
    } else if (faceStep == 3) {
      Serial.println("Look right");
      faceTarget = 40;
      faceNext = millis() + 1700;
    } else {
      faceShow("^   ^", "\\\\___/");   // very happy
      faceTarget = 90;
      faceNext = millis() + 1700;
    }
    faceStep = (faceStep + 1) % 5;
  }
  faceAngle = stepTowards(faceAngle, faceTarget);
  faceServo.write(faceAngle);
}`,
  },
  dial: {
    prefix: 'dial', title: 'Distance dial: the needle shows how far away something is, 0 to 30 cm', includes: ['Servo.h'], helpers: ['stepTowards', 'distanceFrom'],
    body: `const int DIAL_SERVO = 10;
const int DIAL_TRIG = 11;
const int DIAL_ECHO = 13;

Servo dialServo;
int dialAngle = 90;
long dialShown = -1;

void dialSetup() {
  pinMode(DIAL_TRIG, OUTPUT);
  pinMode(DIAL_ECHO, INPUT);
  dialServo.attach(DIAL_SERVO);
}

void dialLoop() {
  long d = constrain(distanceFrom(DIAL_TRIG, DIAL_ECHO), 0, 30);
  if (d != dialShown) {
    Serial.print(d);
    Serial.println(" cm");
    dialShown = d;
  }
  dialAngle = stepTowards(dialAngle, map(d, 0, 30, 180, 0));   // 0 cm = left, 30 cm = right
  dialServo.write(dialAngle);
}`,
  },
  lights: {
    prefix: 'lights', title: 'Lights and horn: beep beep, then flash left and right', includes: [], helpers: [],
    body: `const int LIGHTS_LEFT = A0;
const int LIGHTS_RIGHT = A1;
const int LIGHTS_HORN = A2;

int lightsStep = 0;
unsigned long lightsNext = 0;   // when the next step starts

void lightsShow(int left, int right) {
  digitalWrite(LIGHTS_LEFT, left);
  digitalWrite(LIGHTS_RIGHT, right);
}

void lightsSetup() {
  pinMode(LIGHTS_LEFT, OUTPUT);
  pinMode(LIGHTS_RIGHT, OUTPUT);
  pinMode(LIGHTS_HORN, OUTPUT);
}

void lightsLoop() {
  if (millis() < lightsNext) return;
  int wait = 300;
  if (lightsStep == 0) {
    Serial.println("Beep beep");
    lightsShow(HIGH, HIGH);
    tone(LIGHTS_HORN, 440);
    wait = 150;
  } else if (lightsStep == 1) {
    noTone(LIGHTS_HORN);
    wait = 100;
  } else if (lightsStep == 2) {
    tone(LIGHTS_HORN, 440);
  } else if (lightsStep < 11) {
    noTone(LIGHTS_HORN);
    if (lightsStep % 2 == 1) lightsShow(HIGH, LOW);
    else lightsShow(LOW, HIGH);
  } else {
    lightsShow(LOW, LOW);
    wait = 800;
  }
  lightsStep = (lightsStep + 1) % 12;
  lightsNext = millis() + wait;
}`,
  },
}
