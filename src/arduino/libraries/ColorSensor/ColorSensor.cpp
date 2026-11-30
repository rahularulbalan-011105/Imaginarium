/*
  ColorSensor.cpp - TCS3200 / TCS230 colour sensor library for Arduino.
  Implementation. See ColorSensor.h for the API and wiring notes.
*/

#include "ColorSensor.h"

// Store the five control pins.
ColorSensor::ColorSensor(uint8_t s0, uint8_t s1, uint8_t s2, uint8_t s3, uint8_t out) {
  _s0 = s0; _s1 = s1; _s2 = s2; _s3 = s3; _out = out;
}

// S0..S3 are outputs (filter + scaling selects); OUT is the frequency input.
void ColorSensor::begin() {
  pinMode(_s0, OUTPUT);
  pinMode(_s1, OUTPUT);
  pinMode(_s2, OUTPUT);
  pinMode(_s3, OUTPUT);
  pinMode(_out, INPUT);
  // 20% frequency scaling (S0=HIGH, S1=LOW) is a common, readable default.
  digitalWrite(_s0, HIGH);
  digitalWrite(_s1, LOW);
}

// Read one colour channel by selecting its filter, then measuring OUT.
// On hardware this uses pulseIn(OUT, LOW); here the simulator supplies the
// per-channel value through its sensor interface.
RGB ColorSensor::readRGB() {
  RGB c;
  c.r = readRed();
  c.g = readGreen();
  c.b = readBlue();
  return c;
}

// Classify the RGB reading by its HUE, so a patch keeps its name whether it's
// lit more or less brightly. (The simulator's classifyColor() mirrors this.)
String ColorSensor::readColor() {
  RGB c = readRGB();
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  if (mx < 80) return "Black";                 // too little light back
  if (mx - mn < mx * 0.25) return "White";     // no strong tint (white / grey)
  float h;                                     // hue, 0..360 degrees
  if (mx == c.r)      h = 60.0 * (c.g - c.b) / (mx - mn);
  else if (mx == c.g) h = 120.0 + 60.0 * (c.b - c.r) / (mx - mn);
  else                h = 240.0 + 60.0 * (c.r - c.g) / (mx - mn);
  if (h < 0) h += 360.0;
  if (h < 15 || h >= 330) return "Red";
  if (h < 40)  return "Orange";
  if (h < 70)  return "Yellow";
  if (h < 165) return "Green";
  if (h < 195) return "Cyan";
  if (h < 260) return "Blue";
  return "Magenta";
}

int ColorSensor::readRed() {
  digitalWrite(_s2, LOW);  digitalWrite(_s3, LOW);
  return pulseIn(_out, LOW);
}

int ColorSensor::readGreen() {
  digitalWrite(_s2, HIGH); digitalWrite(_s3, HIGH);
  return pulseIn(_out, LOW);
}

int ColorSensor::readBlue() {
  digitalWrite(_s2, LOW);  digitalWrite(_s3, HIGH);
  return pulseIn(_out, LOW);
}
