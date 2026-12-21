import { serverNow } from '../clock';
import './EDR.css';
/*

 * EDR_ONE_FILE_COPY.jsx

 * Copy this one file into another React/Vite project, then import it as your EDR page.

 * Required npm packages: @mui/material @emotion/react @emotion/styled lucide-react axios

 * Backend expected endpoints/events: GET /api/rig/history, GET /api/rig/latest, WebSocket /ws/realtime.

 * For Modbus projects, keep this UI unchanged and map your Modbus tags in backend to measurement.field names.

 */



import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {

    Box,

    Button,

    Checkbox,

    Chip,

    Dialog,

    DialogActions,

    DialogContent,

    DialogTitle,

    FormControl,

    Grid,

    IconButton,

    ListItemText,

    ListSubheader,

    MenuItem,

    Paper,

    Select,

    TextField,

    ToggleButton,

    ToggleButtonGroup,

    Tooltip as MuiTooltip,

    Typography,

    useTheme

} from '@mui/material';

import {

    Activity,

    ChevronsDown,

    ChevronsUp,

    Clock,

    Download,

    Gauge,

    Minus,

    Plus,

    Radio,

    Ruler,

    Settings,

    SlidersHorizontal,

    Trash2

} from 'lucide-react';

import axios from 'axios';

import { getModbusDevices, getPreference, getRigData, setPreference } from '../api';





const edrCatalog = {

  "categories": [

    {

      "id": "drilling",

      "label": "Drilling",

      "fields": [

        {

          "id": "bit_depth",

          "label": "Bit Depth",

          "unit": "m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Bit Depth-m"

        },

        {

          "id": "delta_torque",

          "label": "Delta Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5000,

          "plcTag": "Delta Torque-daN*m"

        },

        {

          "id": "hole_depth",

          "label": "Hole Depth",

          "unit": "m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "TOTAL BIT Depth-m"

        },

        {

          "id": "hook_load",

          "label": "Hook Load",

          "unit": "ton",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "drilling.hook_load"

        },

        {

          "id": "operation_mode",

          "label": "Operation",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 4,

          "plcTag": "Operation-1=DRILLING, 2=TRIP IN, 3=TRIP OUT, 4=CASING"

        },

        {

          "id": "rop",

          "label": "ROP",

          "unit": "m/h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 80,

          "plcTag": "ROP-m/h"

        },

        {

          "id": "rpm",

          "label": "Rotary RPM",

          "unit": "rpm",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 250,

          "plcTag": "Drill String Speed-RPM"

        },

        {

          "id": "torque",

          "label": "Rotary Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "Drill String Torque-daN*m"

        },

        {

          "id": "tong_torque",

          "label": "Tong Torque",

          "unit": "ft-lbf",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5000,

          "plcTag": "TONG_TRQ"

        },

        {

          "id": "wob",

          "label": "Weight on Bit",

          "unit": "ton",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "WOB -Ton"

        }

      ]

    },

    {

      "id": "drawworks",

      "label": "Drawworks",

      "fields": [

        {

          "id": "block_position",

          "label": "Block Position",

          "unit": "m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 35,

          "plcTag": "ACS Actual Block Position"

        },

        {

          "id": "hook_load",

          "label": "Hook Load",

          "unit": "ton",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Weight on Hook -Ton"

        },

        {

          "id": "rope_wear",

          "label": "Ropes Wear/Km",

          "unit": "m/h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "Ropes Wear-ton/km"

        }

      ]

    },

    {

      "id": "mudpump",

      "label": "Mud Pump",

      "fields": [

        {

          "id": "delta_pressure",

          "label": "Delta SPP",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Delta SPP-Bar"

        },

        {

          "id": "flow_in",

          "label": "Flow In",

          "unit": "L/min",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1200,

          "plcTag": "Mud Pump Inlet Flow-Lt/min"

        },

        {

          "id": "flow_out_percentage",

          "label": "Flow Out",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "mudpump.flow_out_percentage"

        },

        {

          "id": "flow_out",

          "label": "Mud Return Flow -%",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "Mud Return Flow -%"

        },

        {

          "id": "pressure",

          "label": "Pump Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "SPP-Bar"

        },

        {

          "id": "spm",

          "label": "SPM",

          "unit": "spm",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "Mud Pumps Total SPM-SPM"

        },

        {

          "id": "pump_1_spm",

          "label": "Pump 1 SPM",

          "unit": "spm",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "MP1_SPM"

        },

        {

          "id": "pump_2_spm",

          "label": "Pump 2 SPM",

          "unit": "spm",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "MP2_SPM"

        },

        {

          "id": "total_spm",

          "label": "Total SPM",

          "unit": "spm",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 400,

          "plcTag": "Mud Pumps Totals Strokes-Count"

        }

      ]

    },

    {

      "id": "fluid",

      "label": "Fluid",

      "fields": [

        {

          "id": "trip_tank_percentage",

          "label": "Active TripTank Volume Gain/Loss -%",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Active TripTank Volume Gain/Loss -%"

        },

        {

          "id": "tank_1",

          "label": "Mud Tank 1 Volume",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Mud Tank 1 Volume -m^3"

        },

        {

          "id": "tank_2",

          "label": "Mud Tank 2 Volume",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Mud Tank 2 Volume -m^3"

        },

        {

          "id": "tank_3",

          "label": "Mud Tank 3 Volume",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Mud Tank 3 Volume -m^3"

        },

        {

          "id": "tank_4",

          "label": "Mud Tank 4 Volume",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Mud Tank 4 Volume -m^3"

        },

        {

          "id": "tank_gain_loss",

          "label": "Tank Gain/Loss",

          "unit": "m3",

          "precision": 1,

          "defaultMin": -50,

          "defaultMax": 50,

          "plcTag": "Active Tank Volume Gain/Loss -m^3"

        },

        {

          "id": "total_tank_volume",

          "label": "Tank Volume",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "Total Active Tank Volume-m^3"

        },

        {

          "id": "trip_tank",

          "label": "Trip Tank",

          "unit": "m3",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 50,

          "plcTag": "Trip Tank Active Mud Volume -m^3"

        }

      ]

    },

    {

      "id": "wellhead",

      "label": "Wellhead / Pressures",

      "fields": [

        {

          "id": "casing_pressure",

          "label": "Casing Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 350,

          "plcTag": "Casing Pressure-Bar"

        },

        {

          "id": "tubing_pressure",

          "label": "Tubing Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 350,

          "plcTag": "Tubing Pressure-Bar"

        },

        {

          "id": "wellhead_pressure",

          "label": "Wellhead Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 350,

          "plcTag": "Wellhead Pressure-Bar"

        },

        {

          "id": "rig_air_pressure",

          "label": "Rig Air Pressure",

          "unit": "psi",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 200,

          "plcTag": "RAP"

        }

      ]

    },

    {

      "id": "safety",

      "label": "Safety",

      "fields": [

        {

          "id": "esd_active",

          "label": "Emergency Stop",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "Emergency Stop-0=NORMAL, 1=ESD ACTIVE"

        },

        {

          "id": "lockout_active",

          "label": "Equipment Lockout",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "Equipment Lockout-0=NORMAL, 1=LOCKED OUT"

        }

      ]

    },

    {

      "id": "cat_engine",

      "label": "CAT Engine",

      "fields": [

        {

          "id": "battery_voltage",

          "label": "Battery Voltage",

          "unit": "V",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 32,

          "plcTag": "CAT Engine ElectricalPotential"

        },

        {

          "id": "pedal_position",

          "label": "CAT Engine ACCELERATION PEDAL POSITION",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 50,

          "plcTag": "CAT Engine ACCELERATION PEDAL POSITION"

        },

        {

          "id": "coolant_level",

          "label": "CAT Engine CoolantLevelPercentage",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "CAT Engine CoolantLevelPercentage"

        },

        {

          "id": "fuel_temp",

          "label": "CAT Engine FuelTemperature",

          "unit": "C",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 120,

          "plcTag": "CAT Engine FuelTemperature"

        },

        {

          "id": "total_fuel",

          "label": "CAT Engine TotalFuelUsed",

          "unit": "L",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "CAT Engine TotalFuelUsed"

        },

        {

          "id": "total_hours",

          "label": "CAT Engine TotalHoursOperation",

          "unit": "h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10000,

          "plcTag": "CAT Engine TotalHoursOperation"

        },

        {

          "id": "run_hours",

          "label": "CAT RunHours",

          "unit": "h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10000,

          "plcTag": "CAT RunHours"

        },

        {

          "id": "source_cmd",

          "label": "CAT Sourcecmd",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 6,

          "plcTag": "CAT Sourcecmd-0=NONE, 1=LOCAL, 2=REMOTE, 3=MANUAL, 4=AUTO, 5=DCC, 6=---"

        },

        {

          "id": "status",

          "label": "CAT Status",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 7,

          "plcTag": "CAT status- -1=UNKNOWN, 0=READY, 1=IN PROGRESS, 2=STATUS DONE, 3=EMERGENCY NOT OK, 4=NOT READY, 5=FAULT, 6 = RUNNING + FAULT, 7=STOP FORCED "

        },

        {

          "id": "coolant_temp",

          "label": "Coolant Temp",

          "unit": "C",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 120,

          "plcTag": "CAT Engine CoolantTemperature"

        },

        {

          "id": "load",

          "label": "Engine Load",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "CAT Engine TorquePercentage"

        },

        {

          "id": "rpm",

          "label": "Engine RPM",

          "unit": "rpm",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2000,

          "plcTag": "CAT Engine speed RPM"

        },

        {

          "id": "fuel_pressure",

          "label": "Fuel Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 20,

          "plcTag": "CAT Engine FuelDeliveryPressure"

        },

        {

          "id": "fuel_rate",

          "label": "Fuel Rate",

          "unit": "L/h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 120,

          "plcTag": "CAT Engine FuelRate"

        },

        {

          "id": "oil_pressure",

          "label": "Oil Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10,

          "plcTag": "CAT Engine OilPressure"

        }

      ]

    },

    {

      "id": "acs",

      "label": "ACS",

      "fields": [

        {

          "id": "calibration_status",

          "label": "ACS Calibration Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 11,

          "plcTag": "ACS Calibration status--1=UNKNOWN, 1=SEQ IN PROGRESS, 2=NOT CALIBRATED, 3=CALIBRATED,10=MOVE UP TO CROWN, 10=MOVE UP TO CROWN, 11=MOVE DOWN TO TAG LOW "

        },

        {

          "id": "status",

          "label": "ACS Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 3,

          "plcTag": "ACS status-0=UNKNONE, 1=ON, 2=OFF, 3=DISABLE "

        },

        {

          "id": "block_position",

          "label": "Block Position",

          "unit": "m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 35,

          "plcTag": "acs.block_position"

        },

        {

          "id": "bottomsaver",

          "label": "Bottomsaver",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "ACS Bottomsaver in mm"

        },

        {

          "id": "crownsaver",

          "label": "Crownsaver",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "ACS Crownsaver in mm"

        },

        {

          "id": "floorsaver",

          "label": "Floorsaver",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "ACS floorsaver in mm"

        },

        {

          "id": "lower_tag",

          "label": "Lower Tag",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "ACS Lowertag position in mm"

        },

        {

          "id": "upper_tag",

          "label": "Upper Tag",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "ACS UPPERTAG POSITION mm"

        }

      ]

    },

    {

      "id": "hpu",

      "label": "HPU",

      "fields": [

        {

          "id": "aux_pressure",

          "label": "Aux Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 300,

          "plcTag": "HPU Auxilary line pressure in bar"

        },

        {

          "id": "discharge_pressure",

          "label": "Discharge Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 300,

          "plcTag": "HPU Discharge line pressure in bar"

        },

        {

          "id": "gate_valve",

          "label": "HPU Gate Valve",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 1,

          "plcTag": "HPU Gate valve-1=OPEN, 0=CLOSE"

        },

        {

          "id": "htd_pump1_flow",

          "label": "HTD PUMP-2 Flow Rate",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "HPU HydrPumpHTD pump1 actual flow %"

        },

        {

          "id": "htd_pump1_press",

          "label": "HTD PUMP-2 Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "HPU HydrPumpHTD pump1 Actual Press bar"

        },

        {

          "id": "htd_pump1_status",

          "label": "HTD PUMP-2 Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU HydrPumpHTD pump1 status-0=NOT READY, 1=READY, 2=ENABLE"

        },

        {

          "id": "htd_pump2_flow",

          "label": "HTD PUMP-4 Flow Rate",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "HPU HydrPumpHTD pump2 actual flow %"

        },

        {

          "id": "htd_pump2_press",

          "label": "HTD PUMP-4 Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "HPU HydrPumpHTD pump2 Actual Press bar"

        },

        {

          "id": "htd_pump2_status",

          "label": "HTD PUMP-4 Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU HydrPumpHTD pump2 status-0=NOT READY, 1=READY, 2=ENABLE"

        },

        {

          "id": "pdw_pump_flow",

          "label": "PUMP-3 PDW Flow Rate",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "HPU HydrPumpPDW actual flow %"

        },

        {

          "id": "pdw_pump_press",

          "label": "PUMP-3 PDW Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "HPU HydrPumpPDW Actual Press bar"

        },

        {

          "id": "pdw_pump_status",

          "label": "PUMP-3 PDW Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU HydrPumpPDW status-0=NOT READY, 1=READY, 2=ENABLE"

        },

        {

          "id": "oil_filter_1",

          "label": "HPU Oil Filter:1",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:1-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_2",

          "label": "HPU Oil Filter:2",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:2-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_3",

          "label": "HPU Oil Filter:3",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:3-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_4",

          "label": "HPU Oil Filter:4",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:4-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_5",

          "label": "HPU Oil Filter:5",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:5-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_6",

          "label": "HPU Oil Filter:6",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:6-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_7",

          "label": "HPU Oil Filter:7",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:7-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_filter_8",

          "label": "HPU Oil Filter:8",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "HPU Oil filter:8-1=OK, 0=CLOGGED"

        },

        {

          "id": "oil_level_status",

          "label": "HPU Oil Level",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 4,

          "plcTag": "HPU Oil level-0=Level OK, 1=Level Low, 2=Level Low-Low, 3=Level High, 4= Level High-High"

        },

        {

          "id": "oil_temp_status",

          "label": "HPU Oil Temp",

          "unit": "C",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 3,

          "plcTag": "HPU Oil temp-0=Temp. OK, 1=Temp. Low, 2=Temp. High, 3=Temp. High-High"

        },

        {

          "id": "op_mode",

          "label": "HPU Oprmode-0 = Unknown, 1 = Drilling 2 = RigUp",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU Oprmode-0 = Unknown, 1 = Drilling 2 = RigUp"

        },

        {

          "id": "pilot_pressure",

          "label": "HPU Pilot ActLSPress",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "HPU Pilot ActLSPress bar"

        },

        {

          "id": "pilot_status",

          "label": "HPU Pilot Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU Pilot status-0=OFF, 1=ON, 2=FAULT"

        },

        {

          "id": "run_hours",

          "label": "HPU RUN HOURS",

          "unit": "h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10000,

          "plcTag": "HPU RUN HOURS"

        },

        {

          "id": "status",

          "label": "HPU Status-0 = OFF, 1 = ON In IDLE, 2 = ON",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HPU status-0 = OFF, 1 = ON in IDLE, 2 = ON "

        },

        {

          "id": "oil_level",

          "label": "Oil Level",

          "unit": "%",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 100,

          "plcTag": "HPU ActOil level in %"

        },

        {

          "id": "oil_temp",

          "label": "Oil Temp",

          "unit": "C",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 120,

          "plcTag": "HPU ActTemp in c"

        }

      ]

    },

    {

      "id": "htd",

      "label": "HTD",

      "fields": [

        {

          "id": "brake_status",

          "label": "HTD Brake Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "HTD Brake Status-0=Unknown, 1 = Closing, 2 = Closed, 3 = Opening, 4 = Open, 5 = Fault"

        },

        {

          "id": "rpm_command",

          "label": "HTD COMMAND",

          "unit": "rpm",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 250,

          "plcTag": "HTD rpm COMMAND"

        },

        {

          "id": "elevator_status",

          "label": "HTD Elevator Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "HTD Elevator Status-0= Uncknown, 1 = Opening, 2 = Closing, 3 = Open, 4 = Close, 5 = Fault"

        },

        {

          "id": "gear_status",

          "label": "HTD GEAR Status",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 8,

          "plcTag": "HTD GEAR status--2=UNKNOWN, -1=FAULT, 1=GEAR 1, 2=GEAR 2, 3=GEAR 3, 4=GEAR 4. 5= GEAR 1 REGENERATIVE, 6= GEAR 2 REGENERATIVE, 7=GEAR 3 REGENERATIVE, 8= GEAR 4 REGENERATIVE"

        },

        {

          "id": "ibop_status",

          "label": "HTD IBOP Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "HTD IBOP Status-0= Uncknown, 1 = Opening, 2 = Closing, 3 = Open, 4 = Close, 5 = Fault"

        },

        {

          "id": "inclination_status",

          "label": "HTD Inclination Status",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 8,

          "plcTag": "HTD Inclination status-1= Inclination IN in progress, 2=Inclination IN, 3=Inclination OUT in progress, 4=Inclinated OUT, 5=Half Way, 6=Stand Still, 7=Tilted In, 8=Tilted Out"

        },

        {

          "id": "link_rotation_status",

          "label": "HTD Link Rotation Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 7,

          "plcTag": "HTD Link rotation Status-0= Uncknown, 1 = Unlocking, 2 = Unlocked, 3 = Rot. Fwd, 4 = Rot. Bwd, 5 = Locking, 6 = Locked ,  7 = Fault"

        },

        {

          "id": "tilt_status",

          "label": "HTD Link Tilt Status-0 = None, 1 = Float ON, 2 = Vertical, 3 = Float OFF, 4 = Extend, 5 = Retract, 6 = Fault",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 6,

          "plcTag": "HTD Link Tilt status-0 = None, 1 = Float ON, 2 = Vertical, 3 = Float OFF, 4 = Extend, 5 = Retract, 6 = Fault"

        },

        {

          "id": "lube_status",

          "label": "HTD Lube Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 3,

          "plcTag": "HTD Lube Status-0=OFF, 1=CMD RUN, 2=RUNNING, 3 = FAULT"

        },

        {

          "id": "op_mode",

          "label": "HTD Opmode-0 = Unknown, 1 = Dolly 2 = Link",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HTD opmode-0 = Unknown, 1 = Dolly 2 = Link"

        },

        {

          "id": "rpm_request",

          "label": "HTD Request",

          "unit": "rpm",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 250,

          "plcTag": "HTD rpm Request"

        },

        {

          "id": "rotation_status",

          "label": "HTD Rotation Status-0 = Stand Still, 1 = Rotation FWD, 2 = Rotation BWD, 3 = Neutral",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 3,

          "plcTag": "HTD Rotation Status-0 = Stand still, 1 = Rotation FWD, 2 = Rotation BWD, 3 = Neutral"

        },

        {

          "id": "rpm",

          "label": "HTD RPM",

          "unit": "rpm",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 250,

          "plcTag": "HTD rpm"

        },

        {

          "id": "status",

          "label": "HTD Status-0 = OFF, 1 = ON In IDLE, 2 = ON",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HTD status-0 = OFF, 1 = ON in IDLE, 2 = ON "

        },

        {

          "id": "suspension_status",

          "label": "HTD Suspensions Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "HTD suspensions Status-0=none, 1= in push, 2= in pull"

        },

        {

          "id": "tilt_status_db65",

          "label": "HTD Tilt Status",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 6,

          "plcTag": "HTD Tilt status-1= Tilting IN, 2=Tilt IN, 3=Tilting OUT, 4=Tilt OUT, 5=Half Way, 6=Stand Still"

        },

        {

          "id": "torque",

          "label": "HTD Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2000,

          "plcTag": "HTD TORQUE DaNm"

        },

        {

          "id": "torque_command",

          "label": "HTD Torque COMMAND",

          "unit": "daN.m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "HTD torque COMMAND"

        },

        {

          "id": "torque_request",

          "label": "HTD Torque Request",

          "unit": "daN.m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "HTD torque Request"

        },

        {

          "id": "working_hours",

          "label": "HTD WORKING HOURS",

          "unit": "h",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10000,

          "plcTag": "HTD WORKING HOURS"

        },

        {

          "id": "working_minutes",

          "label": "HTD WORKING MINUTES",

          "unit": "min",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 10000,

          "plcTag": "HTD WORKING MINUTES"

        },

        {

          "id": "work_mode",

          "label": "HTD Workmode-0 = Unknown, 1 = Drill, 2 = Spin, 3 = Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 3,

          "plcTag": "HTD workmode-0 = Unknown, 1 = Drill, 2 = Spin, 3 = Torque"

        },

        {

          "id": "inclination",

          "label": "Inclination",

          "unit": "deg",

          "precision": 1,

          "defaultMin": -90,

          "defaultMax": 90,

          "plcTag": "HTD Inclination angle in %"

        },

        {

          "id": "vertical_speed",

          "label": "Vertical Speed",

          "unit": "m/s",

          "precision": 2,

          "defaultMin": -5,

          "defaultMax": 5,

          "plcTag": "HTD vertical speed"

        }

      ]

    },

    {

      "id": "cwk",

      "label": "CWK",

      "fields": [

        {

          "id": "clamp_force",

          "label": "Clamp Force",

          "unit": "kN",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "CWK Clamp Actcloseforce"

        },

        {

          "id": "clamp_pressure",

          "label": "Clamp Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 300,

          "plcTag": "CWK Clamp close pressure"

        },

        {

          "id": "carrier_status",

          "label": "CWK Carrier",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 6,

          "plcTag": "CWK Carrier-1= STOP, 2=PARKING POSITION, 3= WORK POSITION, 4= LIFTING, 5=LOWERING, 6=FAULT"

        },

        {

          "id": "clamp_status",

          "label": "CWK Clamp",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "CWK Clamp-0=NONE, 1=OPENING, 2=CLOSING, 3=IS OPEN, 4=IS CLOSE, 5=FAULT"

        },

        {

          "id": "clamp_force_ok",

          "label": "CWK Clamp Actcloeforce Ok",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "CWK Clamp Actcloeforce ok"

        },

        {

          "id": "clamp_pressure_ok",

          "label": "CWK Clamp Close Pressure OK",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "CWK Clamp close pressure OK"

        },

        {

          "id": "indexer_dx",

          "label": "CWK Indexer DX",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 3,

          "plcTag": "CWK Indexer DX-1=UP, 2=DOWN, 3=FAULT"

        },

        {

          "id": "indexer_sx",

          "label": "CWK Indexer SX",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 3,

          "plcTag": "CWK Indexer SX-1=UP, 2=DOWN, 3=FAULT"

        },

        {

          "id": "kickers_dx",

          "label": "CWK Kickers DX",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 3,

          "plcTag": "CWK Kickers DX-1=EXTEND, 2=RETRACT, 3=FAULT"

        },

        {

          "id": "kickers_sx",

          "label": "CWK Kickers SX",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 3,

          "plcTag": "CWK Kickers SX-1=EXTEND, 2=RETRACT, 3=FAULT"

        },

        {

          "id": "skate_status",

          "label": "CWK Skate",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 5,

          "plcTag": "CWK Skate-1=IDLE, 2=PARKING POSITION, 3=FWD CMD, 4=BWD CMD, 5=FAULT"

        },

        {

          "id": "slide_status",

          "label": "CWK Slide",

          "unit": "",

          "precision": 0,

          "defaultMin": -1,

          "defaultMax": 5,

          "plcTag": "CWK Slide-1=IDLE, 2=PARKING POSITION, 3=FWD CMD, 4=BWD CMD, 5=FAULT"

        },

        {

          "id": "source_cmd",

          "label": "CWK Sourcecmd-0 = UNKNOWN, 1 = DCC, 2 = RADIOCONTROL",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "CWK sourcecmd-0 = UNKNOWN, 1 = DCC, 2 = RADIOCONTROL"

        },

        {

          "id": "status",

          "label": "CWK Status",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "CWK status-0= NOT IN PARK POSITION, 1=PARK POSITION "

        }

      ]

    },

    {

      "id": "pct",

      "label": "PCT",

      "fields": [

        {

          "id": "clamp_low_pressure",

          "label": "Clamp Lower Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 300,

          "plcTag": "PCT Clamp low close pressure"

        },

        {

          "id": "clamp_up_pressure",

          "label": "Clamp Upper Pressure",

          "unit": "bar",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 300,

          "plcTag": "PCT Clamp up close pressure"

        },

        {

          "id": "last_makeup_torque",

          "label": "Last Makeup Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "PCT ClampLastMakeUpTorque-daN*m"

        },

        {

          "id": "makeup_torque",

          "label": "Makeup Torque",

          "unit": "daN.m",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "PCT Makeup Torque-daN*m"

        },

        {

          "id": "clamp_low_force",

          "label": "PCT Clamp Low ActCloseForce",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "PCT Clamp low ActCloseForce"

        },

        {

          "id": "clamp_low_force_ok",

          "label": "PCT Clamp Low ActCloseForce Ok",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "PCT Clamp low ActCloseForce ok"

        },

        {

          "id": "clamp_low_pressure_ok",

          "label": "PCT Clamp Low Close Pressure Ok",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "PCT Clamp low close pressure ok"

        },

        {

          "id": "clamp_low_open_ok",

          "label": "PCT Clamp Low Open Pressure Ok",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "PCT Clamp low open pressure ok"

        },

        {

          "id": "clamp_rotation_status",

          "label": "PCT Clamp Roatation",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "PCT Clamp Roatation-0=NONE, 1=NOT ALLIGNED, 2=ALLIGNED, 3=MAKE-UP, 4=BREAK-OUT, 5=FAULT"

        },

        {

          "id": "clamp_up_force",

          "label": "PCT Clamp Up ActCloseForce",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "PCT Clamp up ActCloseForce"

        },

        {

          "id": "clamp_up_force_ok",

          "label": "PCT Clamp Up ActCloseForce Ok",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "PCT Clamp up ActCloseForce ok"

        },

        {

          "id": "clamp_up_pressure_ok",

          "label": "PCT Clamp Up Close Pressure Ok",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "PCT Clamp up close pressure ok"

        },

        {

          "id": "clamp_up_open_ok",

          "label": "PCT Clamp Up Open Pressure Ok",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1,

          "plcTag": "PCT Clamp up open pressure ok"

        },

        {

          "id": "clamp_low_status",

          "label": "PCT Clamplow",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "PCT Clamplow-0=NONE, 1=OPENING, 2=CLOSING, 3=IS OPEN, 4=IS CLOSE, 5=FAULT"

        },

        {

          "id": "clamp_up_status",

          "label": "PCT ClampUp",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 5,

          "plcTag": "PCT ClampUp-0=NONE, 1=OPENING, 2=CLOSING, 3=IS OPEN, 4=IS CLOSE, 5=FAULT"

        },

        {

          "id": "dolly_direction",

          "label": "PCT DOLLY UP DOWN",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "PCT DOLLY UP DOWN-0=NO CMD ACTIVE, 1=MOVE UP, 2=MOVE DOWN"

        },

        {

          "id": "dolly_status",

          "label": "PCT DollyWorkPark",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 6,

          "plcTag": "PCT DollyWorkPark-0=NONE, 1=OUT PARK. POS, 2=MOVE WORK, 3=MOVE PARK, 4=IN PARK, 5=FAULT, 6=in work"

        },

        {

          "id": "op_mode",

          "label": "PCT Operation Mode-0 = UNKNOWN, 1 = NORMAL, 2 = MANUAL",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "PCT Operation mode-0 = UNKNOWN, 1 = NORMAL, 2 = MANUAL"

        },

        {

          "id": "rotation_breakout_pressure",

          "label": "PCT ROTATION ActBOutPress",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "PCT ROTATION ActBOutPress"

        },

        {

          "id": "rotation_makeup_pressure",

          "label": "PCT ROTATION ActMakeUpPress",

          "unit": "",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 500,

          "plcTag": "PCT ROTATION ActMakeUpPress"

        },

        {

          "id": "sequence",

          "label": "PCT Sequence",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 4,

          "plcTag": "PCT Sequence-0=OFF, 1=MAKE-UP, 2=BREAK-OUT, 3=RESET, 4=FAULT"

        },

        {

          "id": "spinner_floating",

          "label": "PCT SPINNER FLOATING",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 10,

          "plcTag": "PCT SPINNER FLOATING-0=OFF, 1=ON, 10=SPINNER NOT MOUNTED"

        },

        {

          "id": "spinner_gripper_status",

          "label": "PCT SPINNER GRIPPER",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 10,

          "plcTag": "PCT SPINNER GRIPPER-0=NONE, 1=OPENING, 2=CLOSING, 3=OPEN, 4=CLOSE, 5=FAULT, 10=SPINNER NOT MOUNTED"

        },

        {

          "id": "spinner_rotation_status",

          "label": "PCT Spinner Rotation",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 10,

          "plcTag": "PCT Spinner Rotation-0=NO CMD ACTIVE, 1=FULLY UP, 2=FULLY DOWN, 3=MAKE-UP, 4= BREAK-OUT. 10=SPINNER NOT MOUNTED"

        },

        {

          "id": "spinner_breakout_torque",

          "label": "PCT SpinnerActBOutTorque",

          "unit": "daN.m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "PCT SpinnerActBOutTorque-daN*m"

        },

        {

          "id": "spinner_makeup_torque",

          "label": "PCT SpinnerActMakeUpTorque",

          "unit": "daN.m",

          "precision": 1,

          "defaultMin": 0,

          "defaultMax": 20000,

          "plcTag": "PCT SpinnerActMakeUpTorque-daN*m"

        },

        {

          "id": "status",

          "label": "PCT STATUS-0 = OFF, 1 = ON In IDLE, 2 = ON",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 2,

          "plcTag": "PCT STATUS-0 = OFF, 1 = ON in IDLE, 2 = ON"

        }

      ]

    },

    {

      "id": "opcua_demo",

      "label": "OPC UA (device)",

      "fields": [

        {

          "id": "dip",

          "label": "Dip Signal",

          "unit": "",

          "precision": 1,

          "defaultMin": -100,

          "defaultMax": 100,

          "plcTag": "opcua_demo.dip"

        },

        {

          "id": "fast_counter",

          "label": "Fast Counter",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "opcua_demo.fast_counter"

        },

        {

          "id": "random_uint",

          "label": "Random Uint",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 4000000,

          "plcTag": "opcua_demo.random_uint"

        },

        {

          "id": "slow_counter",

          "label": "Slow Counter",

          "unit": "",

          "precision": 0,

          "defaultMin": 0,

          "defaultMax": 1000,

          "plcTag": "opcua_demo.slow_counter"

        },

        {

          "id": "spike",

          "label": "Spike Signal",

          "unit": "",

          "precision": 1,

          "defaultMin": -100,

          "defaultMax": 100,

          "plcTag": "opcua_demo.spike"

        }

      ]

    }

  ],

  "defaultLayout": {

    "stripCount": 3,

    "pensPerStrip": 2,

    "strips": [

      {

        "id": "strip-1",

        "title": "Engine / Hookload",

        "pens": [

          {

            "id": "s1p1",

            "metric": "cat_engine.rpm",

            "min": 0,

            "max": 2000,

            "color": "#38bdf8"

          },

          {

            "id": "s1p2",

            "metric": "drawworks.hook_load",

            "min": 0,

            "max": 500,

            "color": "#fbbf24"

          }

        ]

      },

      {

        "id": "strip-2",

        "title": "Pump",

        "pens": [

          {

            "id": "s2p1",

            "metric": "mudpump.pressure",

            "min": 0,

            "max": 500,

            "color": "#4ade80"

          },

          {

            "id": "s2p2",

            "metric": "mudpump.spm",

            "min": 0,

            "max": 100,

            "color": "#f472b6"

          }

        ]

      },

      {

        "id": "strip-3",

        "title": "Engine Health",

        "pens": [

          {

            "id": "s3p1",

            "metric": "cat_engine.coolant_temp",

            "min": 0,

            "max": 120,

            "color": "#a78bfa"

          },

          {

            "id": "s3p2",

            "metric": "cat_engine.oil_pressure",

            "min": 0,

            "max": 10,

            "color": "#fb7185"

          }

        ]

      }

    ]

  }

};



// Standalone defaults for another project.

// Backend should proxy /api and /ws, same as this Drillbit project.

// If your login token key is different, change TOKEN_KEY below.

const TOKEN_KEY = 'token';

axios.defaults.baseURL = axios.defaults.baseURL || '';

axios.interceptors.request.use((config) => {

    const token = typeof window !== 'undefined' ? localStorage.getItem(TOKEN_KEY) : null;

    if (token) {

        config.headers = config.headers || {};

        config.headers.Authorization = `Bearer ${token}`;

    }

    return config;

});



const getRealtimeWsUrl = () => {

    if (typeof window === 'undefined') return null;

    const token = localStorage.getItem(TOKEN_KEY);

    if (!token) return null;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

    const params = new URLSearchParams({ token, client_id: 'edr' });

    return `${protocol}//${window.location.host}/ws/realtime?${params.toString()}`;

};



/*

 * EdrView — reusable, self-contained strip-chart Electronic Drilling Recorder.

 *

 * Rendering is a hand-rolled SVG strip renderer (no recharts) so we control the

 * strip look exactly: shared vertical index axis (time OR depth), multiple pens

 * per strip each on its OWN horizontal [min,max] scale + color, light gridlines,

 * a thin current-value marker, and a FIXED-HEIGHT bottom "variables" block whose

 * content adaptively compacts so every strip's block is the same height and the

 * blocks line up on a shared baseline regardless of pen count.

 *

 * Data plumbing reuses authenticated /api history/latest plus Drillbit's

 * native /ws/realtime stream. Polling remains as a fallback.

 */



// ---------------------------------------------------------------------------

// Catalog helpers

// ---------------------------------------------------------------------------



const METRIC_OPTIONS = edrCatalog.categories.flatMap(category => (

    category.fields.map(field => ({

        id: `${category.id}.${field.id}`,

        label: field.label,

        unit: field.unit || '',

        precision: field.precision ?? 1,

        defaultMin: field.defaultMin ?? 0,

        defaultMax: field.defaultMax ?? 1,

        plcTag: field.plcTag || '',

        categoryId: category.id,

        categoryLabel: category.label

    }))

));

const METRIC_LOOKUP = new Map(METRIC_OPTIONS.map(o => [o.id, o]));

const ALL_METRIC_IDS = METRIC_OPTIONS.map(o => o.id);

const PLC_EXPORT_CHANNEL_IDS = METRIC_OPTIONS

    .filter(option => option.plcTag && option.categoryId !== 'opcua_demo')

    .map(option => option.id);



const COLOR_RE = /^#[0-9a-f]{6}$/i;

const PEN_COLORS = ['#38bdf8', '#fbbf24', '#4ade80', '#f472b6', '#a78bfa', '#fb7185', '#22d3ee', '#f97316'];

const MAX_PENS = 3;

const MAX_READOUTS = 6;

const DEPTH_INDEX_METRIC = 'drilling.hole_depth';

const DEPTH_BIN_M = 0.5;



// Always-on left-band depth readouts (full mode only).

const HOLE_DEPTH_METRIC = 'drilling.hole_depth';

const BIT_DEPTH_METRIC = 'drilling.bit_depth';



// DAQ-10 strips use raw register IDs while the catalog uses grouped IDs.
// Keep their display metadata here so converted TLP torque is labeled correctly.
const RAW_DAQ_CHANNEL_META = {
    TONG_TRQ: { label: 'Tong Torque', unit: 'ft-lbf', precision: 0 },
    'Pipe Torque': { label: 'Tong Torque', unit: 'ft-lbf', precision: 0 },
    // Units below are copied from the register definitions in
    // backend/services/modbus_config.py - none of them are guessed.
    // Channels whose value is converted for display (ROP, GAIN_LSS, TANK_1/2/3,
    // TRIP_TNK, TOTAL_VOL, TORQUE, FLOW_IN) are intentionally absent until the
    // displayed unit is confirmed, so no reading is labelled wrongly.
    STP_PRS: { unit: 'psi' },
    TOT_SPM: { unit: 'spm' },
    MP1_SPM: { unit: 'spm' },
    MP2_SPM: { unit: 'spm' },
    SPM: { unit: 'spm' },
    WOH: { unit: 'ton' },
    WOB: { unit: 'ton' },
    RPM: { unit: 'rpm' },
    BH: { unit: 'm' },
    Depth: { unit: 'm' },
    BitDepth: { unit: 'm' },
    AccumulatorPressure: { unit: 'psi' },
    AnnularPressure: { unit: 'psi' },
    ManifoldPressure: { unit: 'psi' },
    RAP: { unit: 'psi' },
    H2S_BN: { unit: 'ppm' },
    H2S_SS: { unit: 'ppm' },
    LEL_BN: { unit: '%' },
    LEL_SS: { unit: '%' },
};

const channelMeta = (id) => RAW_DAQ_CHANNEL_META[id] || METRIC_LOOKUP.get(id);

const channelLabel = (id) => channelMeta(id)?.label || id.replace(/[._]/g, ' ');

const channelUnit = (id) => channelMeta(id)?.unit || '';

const channelPrecision = (id) => channelMeta(id)?.precision ?? 1;

const channelCategory = (id) => METRIC_LOOKUP.get(id)?.categoryLabel || '';



const numericOrZero = (value) => {

    const n = Number(value);

    return Number.isFinite(n) ? n : 0;

};



const numericOrNull = (value) => {

    if (value == null || value === '') return null;

    const n = Number(value);

    return Number.isFinite(n) ? n : null;

};

const firstNumericValue = (source, keys) => {

    for (const key of keys) {

        const value = numericOrNull(source?.[key]);

        if (value != null) return value;

    }

    return null;

};

const applyDepthAliases = (values, source = null) => {

    const holeDepth = firstNumericValue(
        { ...(source || {}), ...(values || {}) },
        [HOLE_DEPTH_METRIC, 'Depth', 'DEPTH', 'HoleDepth', 'HOLE_DEPTH']
    );

    if (holeDepth != null) {

        values[HOLE_DEPTH_METRIC] = holeDepth;

        if (values.Depth == null) values.Depth = holeDepth;

        if (values.DEPTH == null) values.DEPTH = holeDepth;

    }

    const bitDepth = firstNumericValue(
        { ...(source || {}), ...(values || {}) },
        [BIT_DEPTH_METRIC, 'BitDepth', 'BITDEPTH', 'BIT_DEPTH', 'Bit_Position', 'BIT_POSITION']
    );

    if (bitDepth != null) {

        values[BIT_DEPTH_METRIC] = bitDepth;

        if (values.BitDepth == null) values.BitDepth = bitDepth;

        if (values.BITDEPTH == null) values.BITDEPTH = bitDepth;

    }

    return values;

};

// Saved EDR layouts from earlier installs use grouped IDs, while DAQ-10 history
// is returned under current register and dashboard names. Keep old layouts live.
const EDR_HISTORY_VALUE_ALIASES = {
    'drilling.wob': ['WOB', 'WeightOnBit', 'DAQ10_WOB_FLOAT32'],
    'drilling.rop': ['ROP', 'DAQ10_ROP_FLOAT32'],
    'drilling.rpm': ['RPM', 'DAQ10_RPM_FLOAT32'],
    'drilling.torque': ['TORQUE', 'Torque', 'DAQ10_TORQUE_FLOAT32'],
    'drilling.tong_torque': ['TONG_TRQ', 'Pipe Torque', 'DAQ10_TONG_TRQ_FLOAT32'],
    'drawworks.hook_load': ['WOH', 'HookLoad', 'DAQ10_WOH_FLOAT32'],
    'drawworks.block_position': ['BH', 'BlockPosition', 'DAQ10_BH_FLOAT32'],
    'htd.rpm': ['RPM', 'DAQ10_RPM_FLOAT32'],
    'htd.torque': ['TORQUE', 'Torque', 'DAQ10_TORQUE_FLOAT32'],
    'mudpump.pressure': ['STP_PRS', 'StandpipePressure', 'DAQ10_STP_PRS_FLOAT32'],
    'mudpump.spm': ['TOT_SPM', 'TotalSPM', 'DAQ10_TOT_SPM_FLOAT32'],
    'mudpump.total_spm': ['TOT_SPM', 'TotalSPM', 'DAQ10_TOT_SPM_FLOAT32'],
    'mudpump.pump_1_spm': ['PUMP1', 'MP1_SPM', 'SPM1', 'DAQ10_PUMP1_FLOAT32'],
    'mudpump.pump_2_spm': ['PUMP2', 'MP2_SPM', 'SPM2', 'DAQ10_PUMP2_FLOAT32'],
    'mudpump.flow_in': ['FLOW_IN', 'FLOW_RT', 'FlowRate', 'DAQ10_FLOW_IN_FLOAT32'],
    'mudpump.flow_out_percentage': ['FLOW_OUT', 'FlowOutPercent', 'DAQ10_FLOW_OUT_FLOAT32'],
    'drilling.hole_depth': ['Depth', 'DAQ10_Depth_FLOAT32'],
    'drilling.bit_depth': ['BitDepth', 'DAQ10_BitDepth_FLOAT32'],
};

const fmtValue = (value, precision) => {
    // no value (PLC disconnected, stale, not received) -> "—", never a made-up 0.0
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
    return numericOrZero(value).toFixed(precision);

};



// Trim trailing zeros for compact scale text (0…500 not 0.0…500.0).

const fmtScale = (value) => {

    const n = Number(value);

    if (!Number.isFinite(n)) return '--';

    return String(Math.round(n * 100) / 100);

};



const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const fmtAxisDateTime = (value) => {
    const d = new Date(value);

    const hh = String(d.getHours()).padStart(2, '0');

    const mm = String(d.getMinutes()).padStart(2, '0');

    return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}, ${hh}:${mm}`;

};

const hasRecentRealtimeMessage = (connectedRef, lastMessageRef, maxAgeMs = 5000) => (

    Boolean(connectedRef?.current) && ((Date.now() - (lastMessageRef?.current || 0)) < maxAgeMs)

);

const TELEMETRY_STALE_MS = 10000;


// ---------------------------------------------------------------------------

// Time window presets

// ---------------------------------------------------------------------------



const TIME_WINDOWS = [

    { label: '1m', ms: 1 * 60 * 1000, range: '-1m' },

    { label: '5m', ms: 5 * 60 * 1000, range: '-5m' },

    { label: '15m', ms: 15 * 60 * 1000, range: '-15m' },

    { label: '30m', ms: 30 * 60 * 1000, range: '-30m' },

    { label: '1H', ms: 60 * 60 * 1000, range: '-1h' },

    { label: '2H', ms: 2 * 60 * 60 * 1000, range: '-2h' },

    { label: '4H', ms: 4 * 60 * 60 * 1000, range: '-4h' },

    { label: '6H', ms: 6 * 60 * 60 * 1000, range: '-6h' },

    { label: '12H', ms: 12 * 60 * 60 * 1000, range: '-12h' },

    { label: '24H', ms: 24 * 60 * 60 * 1000, range: '-24h' }

];

const DEPTH_SPANS = [

    { label: '25m', m: 25 },

    { label: '50m', m: 50 },

    { label: '100m', m: 100 },

    { label: '250m', m: 250 },

    { label: '500m', m: 500 }

];



const DEFAULT_TIME_WINDOW_INDEX = 1;

const DEFAULT_DEPTH_SPAN_INDEX = 2;
const GLOBAL_EDR_PREFS_KEY = 'edr-global-preferences';

const EDR_VIEW_CACHE = new Map();



// ---------------------------------------------------------------------------

// Config normalization / persistence

// ---------------------------------------------------------------------------



const upgradePenRange = (pen) => {

    if (!pen || !pen.channelId) return pen;

    const cid = pen.channelId.toLowerCase();

    

    // Upgrade SPM (if old max was 200 or 1)

    if ((cid.includes('spm') || cid.includes('pump1') || cid.includes('pump2') || cid.includes('pump 1') || cid.includes('pump 2')) && !cid.includes('total') && !cid.includes('tot_spm') && !cid.includes('press')) {

        if (pen.max === 200 || pen.max === 1) pen.max = 100;

    }

    // Upgrade Depth (if old max was 3000 or 5000)

    if (cid.includes('depth')) {

        if (pen.max === 3000 || pen.max === 5000) pen.max = 500;

    }

    // Upgrade Block position (if old max was 50 or 25000)

    if (cid.includes('bh') || cid.includes('block')) {

        if (pen.max === 50 || pen.max === 25000) pen.max = 35;

    }

    // Upgrade Tong Torque (if old max was 100 or 20000)

    if (cid.includes('tong') || cid.includes('pipe torque') || cid.includes('tong_trq')) {

        if (pen.max === 100 || pen.max === 20000) pen.max = 5000;

    }

    return pen;

};



const normalizePen = (pen, fallbackColorIndex) => {

    const src = pen && typeof pen === 'object' ? pen : {};

    const channelId = typeof src.channelId === 'string' && src.channelId ? src.channelId : ALL_METRIC_IDS[0];

    const meta = METRIC_LOOKUP.get(channelId);

    let min = Number.isFinite(Number(src.min)) ? Number(src.min) : (meta?.defaultMin ?? 0);

    let max = Number.isFinite(Number(src.max)) ? Number(src.max) : (meta?.defaultMax ?? 1);

    if (max <= min) max = min + 1;

    const normalized = {

        channelId,

        min,

        max,

        color: COLOR_RE.test(src.color || '') ? src.color : PEN_COLORS[fallbackColorIndex % PEN_COLORS.length],

        enabled: src.enabled !== false

    };

    return upgradePenRange(normalized);

};



const normalizeStrips = (strips) => {

    if (!Array.isArray(strips)) return [];

    return strips.map((strip, si) => ({

        title: typeof strip?.title === 'string' && strip.title ? strip.title : `Track ${si + 1}`,

        pens: (Array.isArray(strip?.pens) ? strip.pens : [])

            .slice(0, MAX_PENS)

            .map((pen, pi) => normalizePen(pen, si + pi))

    }));

};



// Keep saved readout ids stable across reloads. Catalog ids are valid, and DAQ-10

// raw register ids are also allowed so readouts do not disappear on remount before

// the device metadata finishes loading.

const normalizeReadouts = (ids) => {

    if (!Array.isArray(ids)) return [];

    const seen = new Set();

    const out = [];

    ids.forEach(id => {

        if (typeof id === 'string' && id && !seen.has(id)) {

            seen.add(id);

            out.push(id);

        }

    });

    return out.slice(0, MAX_READOUTS);

};



const normalizeSelectableIds = (ids, channels, maxCount = MAX_READOUTS) => {

    if (!Array.isArray(ids)) return [];

    const options = Array.isArray(channels) ? channels : [];

    const allowedIds = options

        .map(option => (typeof option === 'string' ? option : option?.id))

        .filter(Boolean);

    if (!allowedIds.length) return normalizeReadouts(ids);

    const allowed = new Set(allowedIds);

    const seen = new Set();

    const out = [];

    ids.forEach(id => {

        if (allowed.has(id) && !seen.has(id)) {

            seen.add(id);

            out.push(id);

        }

    });

    return out.slice(0, maxCount);

};



const guessDaqRange = (channelId, label = '') => {

    const key = `${channelId} ${label}`.toLowerCase();

    if (key.includes('wob')) return { min: 0, max: 15 };

    if (key.includes('woh') || key.includes('hook load')) return { min: 0, max: 150 };

    if (key.includes('bh') || key.includes('block position') || key.includes('block height')) return { min: 0, max: 35 };

    if (key.includes('rotary rpm') || key === 'rpm' || key.includes(' rpm')) return { min: 0, max: 100 };

    if (key.includes('engine rpm')) return { min: 0, max: 2000 };

    if (key.includes('tong') || key.includes('pipe torque') || key.includes('tong_trq')) return { min: 0, max: 5000 };

    if (key.includes('rotary torque') || key.includes('torque')) return { min: 0, max: 100 };

    if (key.includes('standpipe pressure') || key.includes('pump pressure') || key.includes('stp_prs') || key.includes('spp')) return { min: 0, max: 5000 };

    if (key.includes('rap') || key.includes('air pressure') || key.includes('air_pressure')) return { min: 0, max: 200 };

    if (key.includes('tot_spm') || key.includes('total spm')) return { min: 0, max: 200 };

    if (key.includes('spm') || key.includes('pump1') || key.includes('pump2') || key.includes('pump 1') || key.includes('pump 2')) return { min: 0, max: 100 };

    if (key.includes('tot_strk') || key.includes('total strokes')) return { min: 0, max: 100000 };

    if (key.includes('strokes1') || key.includes('strokes2') || key.includes('stroke')) return { min: 0, max: 100000 };

    if (key.includes('flow in')) return { min: 0, max: 1200 };

    if (key.includes('flow out')) return { min: 0, max: 100 };

    if (key.includes('trip_tnk') || key.includes('trip tank')) return { min: 0, max: 10 };

    if (key.includes('tank') && key.includes('gain')) return { min: -50, max: 50 };

    if (key.includes('tank')) return { min: 0, max: 60 };

    if (key.includes('gas') || key.includes('lel') || key.includes('h2s')) return { min: 0, max: 100 };

    return { min: 0, max: 1 };

};



const resolveDaqChannelMeta = (channelId, label = '', unit = '', fallbackMax = 1) => {

    const guessed = guessDaqRange(channelId, label);

    return {

        id: channelId,

        label: label || channelId,

        unit: unit || '',

        defaultMin: guessed.min,

        defaultMax: Number.isFinite(Number(guessed.max)) ? Number(guessed.max) : (Number.isFinite(Number(fallbackMax)) ? Number(fallbackMax) : 1)

    };

};



const shouldApplyAutoRange = (pen, meta) => {

    if (!pen || !meta) return false;

    const min = Number(pen.min);

    const max = Number(pen.max);

    if (!Number.isFinite(min) || !Number.isFinite(max)) return true;

    if (max <= min) return true;

    if (min === 0 && max === 1) return true;

    return false;

};



const loadPersisted = (storageKey, defaultStrips, defaultReadouts) => {

    const fallback = {

        strips: normalizeStrips(defaultStrips),

        indexMode: 'time',

        readouts: normalizeReadouts(defaultReadouts),

        timeWinIdx: DEFAULT_TIME_WINDOW_INDEX,

        depthSpanIdx: DEFAULT_DEPTH_SPAN_INDEX,

        customStart: '',

        customEnd: '',

        customRange: null

    };

    if (!storageKey) return fallback;

    try {

        const localParsed = JSON.parse(localStorage.getItem(storageKey) || 'null');
        const globalParsed = JSON.parse(localStorage.getItem(GLOBAL_EDR_PREFS_KEY) || 'null');
        const parsed = localParsed || globalParsed;

        if (!parsed) return fallback;

        const localStrips = Array.isArray(localParsed)
            ? localParsed
            : localParsed?.strips;
        const strips = normalizeStrips(localStrips);

        // Only adopt a persisted readout list if the key has one saved; otherwise

        // fall back to the prop default (covers first run after this feature ships).

        const readouts = Array.isArray(parsed?.readouts)
            ? normalizeReadouts(parsed.readouts)

            : fallback.readouts;

        const savedTimeWinIdx = Number.isInteger(parsed?.timeWinIdx) && parsed.timeWinIdx >= 0 && parsed.timeWinIdx < TIME_WINDOWS.length
            ? parsed.timeWinIdx
            : null;
        const savedDepthSpanIdx = Number.isInteger(parsed?.depthSpanIdx) && parsed.depthSpanIdx >= 0 && parsed.depthSpanIdx < DEPTH_SPANS.length
            ? parsed.depthSpanIdx
            : null;
        const savedTimeWindowKey = typeof parsed?.timeWindowKey === 'string' ? parsed.timeWindowKey : '';
        const resolvedTimeWinIdx = savedTimeWinIdx ?? Math.max(
            0,
            TIME_WINDOWS.findIndex(opt => opt.range === savedTimeWindowKey)
        );
        const savedDepthSpanM = Number(parsed?.depthSpanM);
        const resolvedDepthSpanIdx = savedDepthSpanIdx ?? Math.max(
            0,
            DEPTH_SPANS.findIndex(opt => opt.m === savedDepthSpanM)
        );
        const savedCustomRange = parsed?.customRange || parsed?.customTimeRange;

        return {

            strips: strips.length ? strips : fallback.strips,

            indexMode: parsed?.indexMode === 'depth' ? 'depth' : 'time',

            readouts,

            timeWinIdx: resolvedTimeWinIdx >= 0 ? resolvedTimeWinIdx : fallback.timeWinIdx,

            depthSpanIdx: resolvedDepthSpanIdx >= 0 ? resolvedDepthSpanIdx : fallback.depthSpanIdx,

            customStart: typeof parsed?.customStart === 'string' ? parsed.customStart : fallback.customStart,

            customEnd: typeof parsed?.customEnd === 'string' ? parsed.customEnd : fallback.customEnd,

            customRange: savedCustomRange && Number.isFinite(savedCustomRange.start) && Number.isFinite(savedCustomRange.stop)

                ? savedCustomRange

                : fallback.customRange

        };

    } catch (e) {

        return fallback;

    }

};

const toDateTimeLocal = (ts) => {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};



const loadPersistedReadoutsOnly = (storageKey) => {

    if (!storageKey) return [];

    try {

        const raw = localStorage.getItem(storageKey);

        if (!raw) return [];

        const parsed = JSON.parse(raw);

        return Array.isArray(parsed?.readouts) ? normalizeReadouts(parsed.readouts) : [];

    } catch (e) {

        return [];

    }

};



// ---------------------------------------------------------------------------

// Channel select (grouped by category)

// ---------------------------------------------------------------------------



function ChannelSelect({ value, onChange, channels, sx, modbusOnly = false, open, onOpen, onClose }) {

    const menuPaperSx = {

        mt: 0.5,

        maxHeight: 388,

        minWidth: 360,

        bgcolor: '#49576d',

        color: '#f8fafc',

        border: '1px solid rgba(203, 213, 225, 0.22)',

        borderRadius: 1,

        boxShadow: '0 20px 40px rgba(0,0,0,0.45)',

        '& .MuiList-root': { py: 0.5 }

    };

    const menuListProps = { autoFocusItem: false, autoFocus: false, dense: true };

    const headerSx = {

        bgcolor: '#263247',

        color: '#d7deea',

        fontWeight: 800,

        lineHeight: '28px',

        fontSize: '0.7rem',

        letterSpacing: 0.45

    };

    const itemSx = {

        minHeight: 38,

        py: 0.25,

        px: 1.25,

        fontSize: '0.82rem',

        color: '#f8fafc',

        bgcolor: '#49576d',

        '&:hover': { bgcolor: '#57708d' },

        '&.Mui-selected': { bgcolor: '#547794' },

        '&.Mui-selected:hover': { bgcolor: '#6185a5' }

    };

    if (modbusOnly || (channels?.length && typeof channels[0] === 'object')) {

        const options = Array.isArray(channels) ? channels : [];

        const selectedValue = options.some(option => option.id === value) ? value : '';

        return (

            <Select

                value={selectedValue}

                onChange={(e) => onChange(e.target.value)}

                open={open}

                onOpen={onOpen}

                onClose={onClose}

                size="small"

                MenuProps={{

                    PaperProps: { sx: menuPaperSx },

                    MenuListProps: menuListProps,

                    disableAutoFocusItem: true,

                    disableAutoFocus: true

                }}

                SelectDisplayProps={{

                    onMouseDown: (e) => {

                        e.preventDefault();

                        e.stopPropagation();

                        onOpen?.(e);

                    }

                }}

                sx={sx}

            >

                <ListSubheader sx={headerSx}>

                    DAQ-10 MODBUS

                </ListSubheader>

                {!options.length && (

                    <MenuItem value="" disabled sx={itemSx}>

                        Loading DAQ-10 Modbus registers...

                    </MenuItem>

                )}

                {options.map(option => (

                    <MenuItem key={option.id} value={option.id} sx={itemSx}>

                        {option.label}{option.unit ? ` (${option.unit})` : ''}

                    </MenuItem>

                ))}

            </Select>

        );

    }

    const allowed = channels && channels.length

        ? new Set(channels)

        : null;

    const groups = edrCatalog.categories

        .map(cat => ({

            cat,

            fields: cat.fields.filter(f => !allowed || allowed.has(`${cat.id}.${f.id}`))

        }))

        .filter(g => g.fields.length);

    return (

        <Select

            value={value}

            onChange={(e) => onChange(e.target.value)}

            open={open}

            onOpen={onOpen}

            onClose={onClose}

            size="small"

            MenuProps={{

                PaperProps: { sx: menuPaperSx },

                MenuListProps: menuListProps,

                disableAutoFocusItem: true,

                disableAutoFocus: true

            }}

            SelectDisplayProps={{

                onMouseDown: (e) => {

                    e.preventDefault();

                    e.stopPropagation();

                    onOpen?.(e);

                }

            }}

            sx={sx}

        >

            {groups.flatMap(({ cat, fields }) => [

                <ListSubheader key={`h-${cat.id}`} sx={headerSx}>

                    {cat.label.toUpperCase()}

                </ListSubheader>,

                ...fields.map(f => (

                    <MenuItem key={`${cat.id}.${f.id}`} value={`${cat.id}.${f.id}`} sx={itemSx}>

                        {f.label}{f.unit ? ` (${f.unit})` : ''}

                    </MenuItem>

                ))

            ])}

        </Select>

    );

}



// ---------------------------------------------------------------------------

// Readouts config (multi-select from the catalog, grouped by category)

// ---------------------------------------------------------------------------



function ReadoutsConfig({ value, onChange, channels, surface, border, text, subText, accent }) {

    const isObjectList = Array.isArray(channels) && channels.length && typeof channels[0] === 'object';

    const allowed = channels && channels.length

        ? new Set(channels.map(item => (typeof item === 'string' ? item : item.id)))

        : null;

    const groups = edrCatalog.categories

        .map(cat => ({

            cat,

            fields: cat.fields.filter(f => !allowed || allowed.has(`${cat.id}.${f.id}`))

        }))

        .filter(g => g.fields.length);



    const handleChange = (e) => {

        const next = typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value;

        onChange(normalizeSelectableIds(next, channels, MAX_READOUTS));

    };

    const popupBg = '#4f5d74';

    const popupHeader = '#263247';

    const popupBorder = 'rgba(203, 213, 225, 0.22)';



    return (

        <FormControl size="small">

            <Select

                multiple

                displayEmpty

                value={value}

                onChange={handleChange}

                MenuProps={{

                    PaperProps: {

                        sx: {

                            mt: 0.5,

                            maxHeight: 520,

                            width: 430,

                            bgcolor: '#49576d',

                            color: '#f8fafc',

                            border: `1px solid ${popupBorder}`,

                            borderRadius: 1,

                            boxShadow: '0 20px 40px rgba(0,0,0,0.5)',

                            '& .MuiList-root': { py: 0.5 }

                        }

                    },

                    MenuListProps: { autoFocusItem: false, autoFocus: false, dense: true },

                    disableAutoFocusItem: true,

                    disableAutoFocus: true

                }}

                IconComponent={() => null}

                renderValue={() => (

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, color: subText }}>

                        <SlidersHorizontal size={15} />

                        <Box component="span" sx={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4 }}>

                            Readouts

                        </Box>

                    </Box>

                )}

                sx={{

                    color: text,

                    bgcolor: surface,

                    '& .MuiSelect-select': { py: 0.55, pl: 1.1, pr: '10px !important' },

                    '& .MuiOutlinedInput-notchedOutline': { borderColor: border },

                    '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: accent }

                }}

            >

                <ListSubheader sx={{ bgcolor: popupHeader, color: '#d7deea', fontWeight: 800, fontSize: '0.66rem', lineHeight: '26px', letterSpacing: 0.45 }}>

                    PICK READOUTS ({value.length}/{MAX_READOUTS})

                </ListSubheader>

                {isObjectList ? (

                    [

                        <ListSubheader key="daq-header" sx={{ bgcolor: popupHeader, fontWeight: 800, lineHeight: '28px', fontSize: '0.7rem', letterSpacing: 0.45, color: '#d7deea' }}>

                            DAQ-10 MODBUS

                        </ListSubheader>,

                        ...channels.map(option => {

                            const id = option.id;

                            const checked = value.includes(id);

                            const atCap = !checked && value.length >= MAX_READOUTS;

                            return (

                                <MenuItem

                                    key={id}

                                    value={id}

                                    disabled={atCap}

                                    sx={{

                                    minHeight: 38,

                                    py: 0.25,

                                    px: 1.1,

                                    fontSize: '0.8rem',

                                    color: '#f8fafc',

                                    bgcolor: '#49576d',

                                    '&:hover': { bgcolor: '#57708d' },

                                    '&.Mui-selected': { bgcolor: '#547794' },

                                    '&.Mui-selected:hover': { bgcolor: '#6185a5' },

                                    '&.Mui-disabled': { bgcolor: '#49576d', color: 'rgba(248,250,252,0.42)' }

                                }}

                            >

                                    <Checkbox size="small" checked={checked} sx={{ p: 0.45, mr: 0.45, color: '#d7deea', '&.Mui-checked': { color: '#38bdf8' } }} />

                                    <ListItemText

                                        primary={`${option.label}${option.unit ? ` (${option.unit})` : ''}`}

                                        primaryTypographyProps={{ sx: { fontSize: '0.8rem', color: 'inherit' } }}

                                    />

                                </MenuItem>

                            );

                        })

                    ]

                ) : groups.flatMap(({ cat, fields }) => [

                    <ListSubheader key={`h-${cat.id}`} sx={{ bgcolor: popupHeader, fontWeight: 800, lineHeight: '28px', fontSize: '0.7rem', letterSpacing: 0.45, color: '#d7deea' }}>

                        {cat.label.toUpperCase()}

                    </ListSubheader>,

                    ...fields.map(f => {

                        const id = `${cat.id}.${f.id}`;

                        const checked = value.includes(id);

                        const atCap = !checked && value.length >= MAX_READOUTS;

                        return (

                            <MenuItem

                                key={id}

                                value={id}

                                disabled={atCap}

                                sx={{

                                    minHeight: 38,

                                    py: 0.25,

                                    px: 1.1,

                                    fontSize: '0.82rem',

                                    color: '#f8fafc',

                                    bgcolor: '#49576d',

                                    '&:hover': { bgcolor: '#57708d' },

                                    '&.Mui-selected': { bgcolor: '#547794' },

                                    '&.Mui-selected:hover': { bgcolor: '#6185a5' },

                                    '&.Mui-disabled': { bgcolor: '#49576d', color: 'rgba(248,250,252,0.42)' }

                                }}

                            >

                                <Checkbox size="small" checked={checked} sx={{ p: 0.5, mr: 0.5, color: '#d7deea', '&.Mui-checked': { color: '#38bdf8' } }} />

                                <ListItemText

                                    primary={`${f.label}${f.unit ? ` (${f.unit})` : ''}`}

                                    primaryTypographyProps={{ sx: { fontSize: '0.82rem', color: 'inherit' } }}

                                />

                            </MenuItem>

                        );

                    })

                ])}

            </Select>

        </FormControl>

    );

}



// ---------------------------------------------------------------------------

// Big numeric readout tile (top row + left depth band share this look)

// ---------------------------------------------------------------------------



function ReadoutTile({ id, value, surface, border, text, subText, accent, valueColor, valueSize = '1.45rem', minWidth = 118, showCategory = true, stale = false }) {

    // The category line is blank for raw DAQ channels - don't reserve a row for nothing.
    const category = showCategory ? channelCategory(id) : '';

    return (

        <Paper

            elevation={0}

            sx={{

                flex: '1 1 0',

                minWidth,

                bgcolor: surface,

                border: `1px solid ${border}`,

                borderRadius: 1,

                px: 1.1,

                py: 0.55,

                display: 'flex',

                flexDirection: 'column',

                justifyContent: 'center',

                gap: 0.1,

                position: 'relative',

                overflow: 'hidden'

            }}

        >

            <Box sx={{ position: 'absolute', left: 0, top: 6, bottom: 6, width: 3, borderRadius: 2, bgcolor: accent, opacity: 0.85 }} />

            <Typography sx={{ color: text, fontSize: '0.7rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>

                {channelLabel(id)}

            </Typography>

            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.5 }}>

                <Typography sx={{ color: valueColor || text, fontSize: valueSize, fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>

                    {fmtValue(value, channelPrecision(id))}

                </Typography>

                <Typography sx={{ color: subText, fontSize: '0.72rem', fontWeight: 700 }}>{channelUnit(id)}</Typography>

                {stale && value != null && (

                    <Typography sx={{ color: '#f59e0b', fontSize: '0.62rem', fontWeight: 800, letterSpacing: 0.4 }}>STALE</Typography>

                )}

            </Box>

            {category && (

                <Typography sx={{ color: subText, fontSize: '0.62rem', opacity: 0.8, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>

                    {category}

                </Typography>

            )}

        </Paper>

    );

}



// ---------------------------------------------------------------------------

// Vertical scroll rail (up/down) — placed on BOTH left and right edges

// ---------------------------------------------------------------------------



function ScrollRail({ onUp, onDown, onHoldUp, onHoldDown, onHoldStop, upTip, downTip, downDisabled, text, border, top, bottom }) {

    const btnSx = {

        color: text,

        border: `1px solid ${border}`,

        borderRadius: 1,

        p: 0.35

    };

    // Press-and-hold: start a repeating scroll on pointer-down, stop on up/leave.

    // The onClick still fires for a quick tap = exactly one step.

    const holdProps = (onHold) => ({

        onPointerDown: (e) => { if (e.button === 0) onHold?.(); },

        onPointerUp: onHoldStop,

        onPointerLeave: onHoldStop,

        onPointerCancel: onHoldStop

    });

    return (

        <Box

            sx={{

                flex: '0 0 auto',

                display: 'flex',

                flexDirection: 'column',

                justifyContent: 'space-between',

                alignItems: 'center',

                mt: `${top}px`,

                mb: `${bottom}px`

            }}

        >

            <MuiTooltip title={upTip} placement="left">

                <span><IconButton size="small" onClick={onUp} {...holdProps(onHoldUp)} sx={btnSx}><ChevronsUp size={16} /></IconButton></span>

            </MuiTooltip>

            <MuiTooltip title={downTip} placement="left">

                <span><IconButton size="small" onClick={onDown} disabled={downDisabled} {...(downDisabled ? {} : holdProps(onHoldDown))} sx={btnSx}><ChevronsDown size={16} /></IconButton></span>

            </MuiTooltip>

        </Box>

    );

}



// ---------------------------------------------------------------------------

// SVG strip chart

// ---------------------------------------------------------------------------



function StripChart({

    strip,

    samples,

    indexMode,

    indexDomain,

    accentColor,

    gridColor,

    axisTextColor,

    surface,

    border,

    subText,

    textColor,

    cursorFrac,

    onCursorMove,

    onCursorLeave,

    fallbackTooltipValues,

    includeCursorDate = false

}) {

    const ref = useRef(null);

    const [size, setSize] = useState({ w: 240, h: 260 });

    useEffect(() => {

        const el = ref.current;

        if (!el || typeof ResizeObserver === 'undefined') return undefined;

        const ro = new ResizeObserver(entries => {

            const cr = entries[0]?.contentRect;

            if (cr) setSize({ w: Math.max(40, cr.width), h: Math.max(40, cr.height) });

        });

        ro.observe(el);

        return () => ro.disconnect();

    }, []);


    const enabledPens = strip.pens.filter(p => p.enabled);

    const { w, h } = size;

    const padX = 6;

    const innerW = Math.max(1, w - padX * 2);



    // Vertical gridlines (5 columns).

    const vLines = [0.25, 0.5, 0.75].map(f => padX + f * innerW);

    // Horizontal gridlines map to the shared index domain.

    const [d0, d1] = indexDomain;

    const span = d1 - d0 || 1;

    // Long history requests are intentionally down-sampled by the backend (3 s up to 15 min, 10 s up to 1 h,
    // 30 s up to 6 h, 2 min up to 24 h). The break threshold must stay above that spacing for every window:
    // span / 288 gave 25 s for 2H while its samples are 30 s apart, so every point was cut off and nothing drew.
    // span / 120 keeps at least 1.5x the spacing in every window; longer outages still show as gaps.
    const telemetryGapMs = indexMode === 'time'
        ? Math.max(TELEMETRY_STALE_MS, Math.min(5 * 60 * 1000, span / 120))
        : TELEMETRY_STALE_MS;

    const yFor = (idx) => ((idx - d0) / span) * h;



    const hTickCount = Math.max(2, Math.min(8, Math.round(h / 48)));

    const hLines = Array.from({ length: hTickCount + 1 }, (_, i) => (i / hTickCount));



    // --- Hover crosshair / tooltip plumbing ---

    // Pointer Y -> fraction of height, scheduled on rAF so mousemove can't thrash.

    const handleMove = (e) => {

        const el = ref.current;

        if (!el) return;

        const rect = el.getBoundingClientRect();

        if (!rect.height) return;

        const frac = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

        onCursorMove?.(frac);

    };

    const handleLeave = () => {

        onCursorLeave?.();

    };



    // Index value under the cursor (timestamp in time mode, depth in depth mode).

    const cursorIndex = cursorFrac == null ? null : d0 + cursorFrac * span;



    // Nearest sample to the cursor index (linear scan — samples are sorted by

    // timestamp/depth; cheap for the ~window-sized buffers we hold).

    const nearestSample = useMemo(() => {

        if (cursorIndex == null || !samples.length) return null;

        const key = indexMode === 'depth' ? 'depth' : 'timestamp';

        let best = null;

        let bestDist = Infinity;

        for (let i = 0; i < samples.length; i += 1) {

            const iv = samples[i][key];

            if (!Number.isFinite(iv)) continue;

            const dist = Math.abs(iv - cursorIndex);

            if (dist < bestDist) { bestDist = dist; best = samples[i]; }

        }

        return best;

    }, [cursorIndex, samples, indexMode]);

    const tooltipSample = useMemo(() => {

        if (nearestSample) return nearestSample;

        if (cursorIndex == null || !fallbackTooltipValues) return null;

        return {

            timestamp: indexMode === 'time' ? cursorIndex : null,

            depth: indexMode === 'depth' ? cursorIndex : null,

            values: fallbackTooltipValues

        };

    }, [cursorIndex, fallbackTooltipValues, indexMode, nearestSample]);



    const fmtIndex = (v) => {

        if (indexMode === 'depth') return `${fmtScale(v)} m`;

        const d = new Date(v);

        if (includeCursorDate) {

            return d.toLocaleString([], {

                year: 'numeric',

                month: '2-digit',

                day: '2-digit',

                hour: '2-digit',

                minute: '2-digit',

                second: '2-digit',

                hour12: false

            });

        }

        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

    };



    // Tooltip box geometry — clamp inside the strip and flip side near edges.

    const showCursorOverlay = cursorFrac != null;

    const showTooltip = showCursorOverlay && tooltipSample != null && enabledPens.length > 0;
    const tooltipNearBottom = (cursorFrac ?? 0) > 0.72;
    const tooltipNearTop = (cursorFrac ?? 0) < 0.14;

    const tipRows = showTooltip

        ? enabledPens.map(pen => ({

            color: pen.color,

            name: channelLabel(pen.channelId),

            unit: channelUnit(pen.channelId),

            value: fmtValue(tooltipSample?.values?.[pen.channelId], channelPrecision(pen.channelId))

        }))

        : [];



    const buildPath = (pen) => {

        const range = pen.max - pen.min || 1;

        let dStr = '';

        let started = false;

        let prevTimestamp = null;

        for (let i = 0; i < samples.length; i += 1) {

            const s = samples[i];

            const raw = numericOrNull(s.values?.[pen.channelId]);

            const idx = indexMode === 'depth' ? s.depth : s.timestamp;

            if (!Number.isFinite(Number(idx)) || raw == null || isZeroedDisconnectedPoint(s.values, s.depth)) {

                started = false;
                prevTimestamp = null;

                continue;

            }

            const clamped = Math.max(pen.min, Math.min(pen.max, Number(raw)));

            const x = padX + ((clamped - pen.min) / range) * innerW;

            const y = yFor(idx);

            const timestamp = Number(s.timestamp);

            const shouldBreak =
                indexMode === 'time'
                && started
                && Number.isFinite(timestamp)
                && Number.isFinite(prevTimestamp)
                && (timestamp - prevTimestamp) > telemetryGapMs;

            dStr += `${shouldBreak || !started ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;

            started = true;

            prevTimestamp = Number.isFinite(timestamp) ? timestamp : prevTimestamp;

        }

        return dStr;

    };



    return (

        <Box

            ref={ref}

            onPointerMove={handleMove}

            onPointerLeave={handleLeave}

            sx={{ position: 'relative', width: '100%', height: '100%' }}

        >

            <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block' }}>

                {/* horizontal index gridlines */}

                {hLines.map((f, i) => (

                    <line key={`h${i}`} x1={0} x2={w} y1={f * h} y2={f * h} stroke={gridColor} strokeWidth={0.5} />

                ))}

                {/* vertical scale gridlines */}

                {vLines.map((x, i) => (

                    <line key={`v${i}`} x1={x} x2={x} y1={0} y2={h} stroke={gridColor} strokeWidth={0.5} />

                ))}

                {/* pens */}

                {enabledPens.map((pen, i) => (

                    <path

                        key={`p${i}`}

                        d={buildPath(pen)}

                        fill="none"

                        stroke={pen.color}

                        strokeWidth={1.6}

                        strokeLinejoin="round"

                        strokeLinecap="round"

                        vectorEffect="non-scaling-stroke"

                    />

                ))}

                {/* hover crosshair (thin horizontal cursor line at the hovered index) */}

                {showCursorOverlay && (

                    <line

                        x1={0}

                        x2={w}

                        y1={cursorFrac * h}

                        y2={cursorFrac * h}

                        stroke={accentColor}

                        strokeWidth={1}

                        opacity={0.85}

                        pointerEvents="none"

                        vectorEffect="non-scaling-stroke"

                    />

                )}

            </svg>

            {/* hover tooltip — index value + per-pen color/name/value at nearest sample */}

            {showTooltip && (

                <Box

                    sx={{

                        position: 'absolute',

                        left: cursorFrac > 0.5 ? 4 : 'auto',

                        right: cursorFrac > 0.5 ? 'auto' : 4,

                        // place near the cursor but keep the box on-screen vertically

                        top: `${Math.max(3, Math.min(97, cursorFrac * 100))}%`,

                        transform: tooltipNearBottom
                            ? 'translateY(calc(-100% - 6px))'
                            : (tooltipNearTop ? 'translateY(6px)' : 'translateY(-50%)'),

                        zIndex: 5,

                        pointerEvents: 'none',

                        bgcolor: surface,

                        border: `1px solid ${border}`,

                        borderRadius: 1,

                        boxShadow: 3,

                        px: 0.85,

                        py: 0.6,

                        maxWidth: '92%',

                        minWidth: 0

                    }}

                >

                    <Typography sx={{ color: subText, fontSize: '0.6rem', fontWeight: 800, letterSpacing: 0.3, mb: 0.35, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>

                        {fmtIndex(cursorIndex)}

                    </Typography>

                    {tipRows.map((r, i) => (

                        <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, lineHeight: 1.25 }}>

                            <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: r.color, flex: '0 0 auto' }} />

                            <Typography component="span" sx={{ color: textColor, fontSize: '0.62rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 110 }}>

                                {r.name}

                            </Typography>

                            <Typography component="span" sx={{ color: r.color, fontSize: '0.66rem', fontWeight: 900, ml: 'auto', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>

                                {r.value}{r.unit ? <Box component="span" sx={{ color: subText, fontSize: '0.85em', fontWeight: 700, ml: 0.25 }}>{r.unit}</Box> : null}

                            </Typography>

                        </Box>

                    ))}

                </Box>

            )}

            {enabledPens.length === 0 && (

                <Box sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none' }}>

                    <Typography sx={{ color: axisTextColor, fontSize: '0.7rem', opacity: 0.6 }}>No pens</Typography>

                </Box>

            )}

        </Box>

    );

}



// ---------------------------------------------------------------------------

// Fixed-height bottom "variables" block — the critical requirement.

//

// Always exactly BOTTOM_H tall. Content adapts to pen count so 1 pen is

// comfortable and 3 pens still fit the SAME height. Compaction order as the

// per-row height shrinks: (1) smaller font, (2) drop min…max scale, (3) drop

// NAME (keep unit), (4) keep only the color-coded VALUE.

// ---------------------------------------------------------------------------



function StripVariables({ strip, latest, compact, surface, border, subText }) {

    const BOTTOM_H = compact ? 56 : 76;

    const enabledPens = strip.pens.filter(p => p.enabled);

    const n = Math.max(1, enabledPens.length);

    const rowH = BOTTOM_H / Math.max(n, compact ? 2 : 1); // reserve at least 2 slots in compact



    // Compaction thresholds keyed off available per-row height.

    const fontValue = rowH >= 40 ? '1.15rem' : rowH >= 30 ? '0.98rem' : rowH >= 22 ? '0.86rem' : '0.78rem';

    const fontMeta = rowH >= 30 ? '0.62rem' : '0.58rem';

    const showScale = rowH >= 30;     // (2) drop scale first

    const showName = rowH >= 24;      // (3) then name (keep unit)



    return (

        <Box

            sx={{

                flex: `0 0 ${BOTTOM_H}px`,

                height: BOTTOM_H,

                mt: 0.5,

                bgcolor: surface,

                border: `1px solid ${border}`,

                borderRadius: 1,

                px: 0.75,

                py: 0.5,

                display: 'flex',

                flexDirection: 'column',

                justifyContent: 'space-evenly',

                overflow: 'hidden'

            }}

        >

            {enabledPens.length === 0 ? (

                <Typography sx={{ color: subText, fontSize: '0.7rem', textAlign: 'center', alignSelf: 'center' }}>—</Typography>

            ) : enabledPens.map((pen, i) => {

                const unit = channelUnit(pen.channelId);

                const value = latest?.[pen.channelId];

                // Full-detail tooltip so a compacted row (unit-only / value-only) is

                // still identifiable on hover: Name (unit) · min…max · current value.

                const tipTitle = `${channelLabel(pen.channelId)}${unit ? ` (${unit})` : ''} · ${fmtScale(pen.min)}…${fmtScale(pen.max)} · ${fmtValue(value, channelPrecision(pen.channelId))}${unit ? ` ${unit}` : ''}`;

                return (

                    <MuiTooltip key={i} title={tipTitle} placement="top" arrow>

                    <Box

                        sx={{

                            display: 'flex',

                            alignItems: 'center',

                            gap: 0.6,

                            minWidth: 0,

                            lineHeight: 1.05,

                            cursor: 'default'

                        }}

                    >

                        <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: pen.color, flex: '0 0 auto' }} />

                        <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>

                            <Typography

                                component="div"

                                sx={{

                                    color: subText,

                                    fontSize: fontMeta,

                                    fontWeight: 700,

                                    textTransform: 'uppercase',

                                    letterSpacing: 0.2,

                                    whiteSpace: 'nowrap',

                                    overflow: 'hidden',

                                    textOverflow: 'ellipsis'

                                }}

                            >

                                {/* compaction (3): drop NAME, keep unit */}

                                {showName

                                    ? `${channelLabel(pen.channelId)}${unit ? ` (${unit})` : ''}`

                                    : (unit || channelLabel(pen.channelId))}

                                {/* compaction (2): drop min…max scale first */}

                                {showScale && (

                                    <Box component="span" sx={{ opacity: 0.7, ml: 0.5 }}>

                                        · {fmtScale(pen.min)}…{fmtScale(pen.max)}

                                    </Box>

                                )}

                            </Typography>

                        </Box>

                        <Typography

                            sx={{

                                color: pen.color,

                                fontSize: fontValue,

                                fontWeight: 900,

                                fontVariantNumeric: 'tabular-nums',

                                whiteSpace: 'nowrap',

                                flex: '0 0 auto'

                            }}

                        >

                            {fmtValue(value, channelPrecision(pen.channelId))}

                            {/* compaction (4): when name+unit are dropped from the meta line, keep unit beside the value */}

                            {!showName && unit ? (

                                <Box component="span" sx={{ fontSize: '0.6em', ml: 0.3, color: subText, fontWeight: 700 }}>{unit}</Box>

                            ) : null}

                        </Typography>

                    </Box>

                    </MuiTooltip>

                );

            })}

        </Box>

    );

}



// ---------------------------------------------------------------------------

// Depth track — the leftmost EDR column.

//

// Reuses the EXACT same row metrics as a pen strip (header height, chart band,

// fixed bottom-block height) so it is header-aligned and baseline-aligned with

// every other strip. The chart band hosts the shared depth/time axis: the same

// horizontal gridlines the strips draw (same hTickCount formula keyed off the

// measured chart height) plus tick labels sitting ON those gridlines, so a

// viewer reads the index across all strips on the same rows. A thin hole-depth

// trace is drawn in depth mode where the bin data supports it. The fixed bottom

// block holds the live HOLE DEPTH + BIT DEPTH readouts on the shared baseline.

//

// Drag-to-scroll on the chart band mirrors the old standalone axis behaviour.

// ---------------------------------------------------------------------------



function DepthAxisChart({

    indexMode,

    indexDomain,

    axisTicks,

    samples,

    maxDepth,

    gridColor,

    subText,

    accent,

    onPointerDown,

    onPointerMove,

    onPointerUp

}) {

    const ref = useRef(null);

    const [size, setSize] = useState({ w: 60, h: 260 });



    useEffect(() => {

        const el = ref.current;

        if (!el || typeof ResizeObserver === 'undefined') return undefined;

        const ro = new ResizeObserver(entries => {

            const cr = entries[0]?.contentRect;

            if (cr) setSize({ w: Math.max(20, cr.width), h: Math.max(40, cr.height) });

        });

        ro.observe(el);

        return () => ro.disconnect();

    }, []);



    const { w, h } = size;



    // SAME horizontal gridline math as StripChart so labels land on the exact

    // rows the strips draw their gridlines.

    const hTickCount = Math.max(2, Math.min(8, Math.round(h / 48)));

    const hLines = Array.from({ length: hTickCount + 1 }, (_, i) => (i / hTickCount));



    // Thin hole-depth trace (depth mode only — the index IS depth, so the trace

    // is a monotonic diagonal that visually ties depth to the gridlines).

    const [d0, d1] = indexDomain;

    const span = d1 - d0 || 1;

    const depthTracePath = useMemo(() => {

        if (indexMode !== 'depth' || !samples.length) return '';

        // In depth mode the y-position already encodes depth; draw a guide line

        // from the top of the visible window down to the current max depth so the

        // operator sees how much of the window holds real (drilled) hole.

        const yMax = Math.max(0, Math.min(1, (maxDepth - d0) / span)) * h;

        if (yMax <= 0) return '';

        const x = w * 0.5;

        return `M${x.toFixed(1)},0L${x.toFixed(1)},${yMax.toFixed(1)}`;

    }, [indexMode, samples.length, maxDepth, d0, span, h, w]);



    return (

        <Box

            ref={ref}

            onPointerDown={onPointerDown}

            onPointerMove={onPointerMove}

            onPointerUp={onPointerUp}

            onPointerLeave={onPointerUp}

            sx={{ position: 'relative', width: '100%', height: '100%', cursor: 'ns-resize', userSelect: 'none', touchAction: 'none' }}

        >

            <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ display: 'block' }}>

                {/* SAME horizontal gridlines as the strips */}

                {hLines.map((f, i) => (

                    <line key={`h${i}`} x1={0} x2={w} y1={f * h} y2={f * h} stroke={gridColor} strokeWidth={0.5} />

                ))}

                {/* time mode: hole depth and bit depth against the same clock as the strips */}

                {indexMode !== 'depth' && samples.length > 1 && (() => {

                    const depths = samples.flatMap(sample => [sample.depth, sample.bitDepth]).filter(value => Number.isFinite(value) && value > 0);

                    if (depths.length < 2) return null;

                    const low = Math.min(...depths);

                    const high = Math.max(...depths);

                    const depthSpan = high - low || 1;

                    const pathFor = (pick) => {
                        let drawing = false;
                        return samples.map((sample) => {
                            const depth = pick(sample);
                            if (!Number.isFinite(depth) || depth <= 0 || !Number.isFinite(sample.timestamp)) {
                                drawing = false;
                                return null;
                            }
                            const x = 8 + ((depth - low) / depthSpan) * Math.max(8, w - 16);
                            const y = ((sample.timestamp - d0) / span) * h;
                            const command = drawing ? 'L' : 'M';
                            drawing = true;
                            return `${command}${x.toFixed(1)},${y.toFixed(1)}`;
                        }).filter(Boolean).join(' ');
                    };

                    const hole = pathFor(sample => sample.depth);

                    const bit = pathFor(sample => sample.bitDepth ?? sample.values?.['drilling.bit_depth'] ?? sample.values?.BitDepth);

                    return (

                        <>

                            {hole && <path d={hole} fill="none" stroke="#22d3ee" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />}

                            {bit && <path d={bit} fill="none" stroke="#fbbf24" strokeWidth={1.4} vectorEffect="non-scaling-stroke" />}

                        </>

                    );

                })()}

                {/* thin hole-depth guide trace (depth mode) */}

                {depthTracePath && (

                    <path

                        d={depthTracePath}

                        fill="none"

                        stroke="#22d3ee"

                        strokeWidth={2}

                        strokeLinecap="round"

                        opacity={0.85}

                        vectorEffect="non-scaling-stroke"

                    />

                )}

            </svg>

            {/* axis unit caption */}

            <Typography sx={{ position: 'absolute', top: 4, left: 0, right: 0, textAlign: 'center', fontSize: '0.6rem', fontWeight: 800, color: subText, textTransform: 'uppercase', pointerEvents: 'none' }}>

                {indexMode === 'depth' ? 'm' : 'time'}

            </Typography>

            {/* tick labels pinned to the gridline fractions (axisTicks share the same domain) */}

            {axisTicks.map((t, i) => {

                const rawY = t.frac * h;

                const safeTop = indexMode === 'time' ? 24 : 14;

                const y = Math.max(safeTop, Math.min(h - 10, rawY));

                return (

                    <Box key={i} sx={{ position: 'absolute', left: 0, right: 0, top: `${y}px`, transform: 'translateY(-50%)', px: 0.25, pointerEvents: 'none' }}>

                        <Typography sx={{ fontSize: '0.62rem', color: subText, textAlign: 'center', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1 }}>

                            {t.label}

                        </Typography>

                    </Box>

                );

            })}

        </Box>

    );

}



function DepthTrack({

    indexMode,

    indexDomain,

    axisTicks,

    samples,

    maxDepth,

    holeDepthVal,

    bitDepthVal,

    headerH,

    bottomH,

    chartBg,

    panelBg,

    border,

    gridColor,

    text,

    subText,

    accent,

    onPointerDown,

    onPointerMove,

    onPointerUp

}) {

    // HOLE / BIT depth as the bottom block, on the SAME baseline + height as the

    // strips' StripVariables block. We mirror StripVariables' geometry (fixed

    // BOTTOM_H, mt: 0.5) exactly rather than hardcoding divergent values.

    const rows = [

        { id: HOLE_DEPTH_METRIC, value: holeDepthVal, color: '#22d3ee' },

        { id: BIT_DEPTH_METRIC, value: bitDepthVal, color: '#fbbf24' }

    ];

    return (

        <Box sx={{ flex: '0 0 198px', minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>

            {/* header — same height/style as a strip header, titled DEPTH */}

            <Box sx={{ height: headerH, display: 'flex', alignItems: 'center', gap: 0.5, mb: '4px' }}>

                <Gauge size={14} color={subText} style={{ flex: '0 0 auto' }} />

                <Typography sx={{ flex: 1, minWidth: 0, color: text, fontSize: '0.74rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>

                    Depth

                </Typography>

            </Box>

            {/* chart band — same chartTop..chartBottom band as the strips; hosts the depth axis */}

            <Box sx={{ flex: '1 1 auto', minHeight: 0, bgcolor: chartBg, border: `1px solid ${border}`, borderRadius: 1, overflow: 'hidden' }}>

                <DepthAxisChart

                    indexMode={indexMode}

                    indexDomain={indexDomain}

                    axisTicks={axisTicks}

                    samples={samples}

                    maxDepth={maxDepth}

                    gridColor={gridColor}

                    subText={subText}

                    accent={accent}

                    onPointerDown={onPointerDown}

                    onPointerMove={onPointerMove}

                    onPointerUp={onPointerUp}

                />

            </Box>

            {/* fixed-height bottom block — mirrors StripVariables geometry for an exact baseline match */}

            <Box

                sx={{

                    flex: `0 0 ${bottomH}px`,

                    height: bottomH,

                    mt: 0.5,

                    bgcolor: panelBg,

                    border: `1px solid ${border}`,

                    borderRadius: 1,

                    px: 0.75,

                    py: 0.5,

                    display: 'flex',

                    flexDirection: 'column',

                    justifyContent: 'space-evenly',

                    overflow: 'hidden'

                }}

            >

                {rows.map((r) => {

                    const unit = channelUnit(r.id);

                    return (

                        <Box key={r.id} sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.05 }}>

                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>

                                <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: r.color, flex: '0 0 auto' }} />

                                <Typography sx={{ color: subText, fontSize: '0.6rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>

                                    {channelLabel(r.id)}

                                </Typography>

                            </Box>

                            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.4, pl: 1.4 }}>

                                <Typography sx={{ color: text, fontSize: '1.35rem', fontWeight: 900, lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>

                                    {fmtValue(r.value, channelPrecision(r.id))}

                                </Typography>

                                <Typography sx={{ color: subText, fontSize: '0.66rem', fontWeight: 700 }}>{unit}</Typography>

                            </Box>

                        </Box>

                    );

                })}

            </Box>

        </Box>

    );

}

function padSamplesToDomain(samples, indexMode, indexDomain) {

    if (!Array.isArray(samples) || samples.length === 0) return [];

    if (indexMode !== 'time') return samples;

    return samples;

}

// true only when the page is served by the rig PC itself (loopback), i.e. no network between browser and server
const IS_LOCAL_PC = typeof window !== 'undefined'
    && ['127.0.0.1', 'localhost', '::1', ''].includes(window.location.hostname);

function isZeroedDisconnectedPoint(values, depth) {
    // Measured zero is valid. Disconnects are represented by null values / timestamp gaps.
    return values?._stale === true;
}



// ---------------------------------------------------------------------------

// Per-strip config dialog

// ---------------------------------------------------------------------------



function StripConfigDialog({ open, onClose, strip, stripIndex, onSave, channels, surface, border, text, subText }) {

    const [draft, setDraft] = useState(strip);

    const [openSelectIndex, setOpenSelectIndex] = useState(null);

    const daqOptions = Array.isArray(channels) ? channels : [];

    const colorInputRefs = useRef([]);

    useEffect(() => { if (open) setDraft(JSON.parse(JSON.stringify(strip))); }, [open, strip]);

    useEffect(() => { if (!open) setOpenSelectIndex(null); }, [open]);



    const updatePen = (pi, patch) => {

        setDraft(prev => ({

            ...prev,

            pens: prev.pens.map((p, i) => (i === pi ? { ...p, ...patch } : p))

        }));

    };

    const onChannel = (pi, channelId) => {

        const meta = daqOptions.find(option => option.id === channelId) || METRIC_LOOKUP.get(channelId);

        const guessed = guessDaqRange(channelId, meta?.label || '');

        const nextMin = Number.isFinite(Number(meta?.defaultMin)) ? Number(meta.defaultMin) : guessed.min;

        const nextMaxRaw = Number.isFinite(Number(meta?.defaultMax)) ? Number(meta.defaultMax) : guessed.max;

        const nextMax = nextMaxRaw > nextMin ? nextMaxRaw : guessed.max;

        updatePen(pi, {

            channelId,

            min: nextMin,

            max: nextMax

        });

    };

    const addPen = () => {

        const firstChannelId = daqOptions[0]?.id || (typeof channels?.[0] === 'string' ? channels[0] : ALL_METRIC_IDS[0]);

        setDraft(prev => ({

            ...prev,

            pens: [...prev.pens, normalizePen({ channelId: firstChannelId }, prev.pens.length)]

        }));

    };

    const removePen = (pi) => {

        setDraft(prev => ({ ...prev, pens: prev.pens.filter((_, i) => i !== pi) }));

    };



    const dialogBg = '#58667a';

    const rowBg = '#5f6d83';

    const fieldBg = '#4e5c71';

    const strongBorder = 'rgba(214, 223, 236, 0.22)';

    const dialogText = '#f8fafc';

    const mutedText = '#d7deea';

    const labelBg = dialogBg;

    const fieldSx = {

        '& .MuiInputLabel-root': { color: mutedText, fontSize: 14, fontWeight: 500 },

        '& .MuiInputLabel-root.Mui-focused': { color: mutedText },

        '& .MuiInputBase-root': { color: dialogText, bgcolor: fieldBg, fontSize: 16, fontWeight: 500 },

        '& .MuiOutlinedInput-input': { py: 1.05 },

        '& .MuiOutlinedInput-notchedOutline': { borderColor: strongBorder },

        '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.42)' },

        '& .Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: '#d1d5db' }

    };



    return (

        <Dialog

            open={open}

            onClose={onClose}

            maxWidth="md"

            fullWidth

            sx={{

                '& .MuiDialog-paper': {

                    bgcolor: `${dialogBg} !important`,

                    color: `${dialogText} !important`,

                    border: `1px solid ${strongBorder}`,

                    borderRadius: 1,

                    boxShadow: '0 22px 60px rgba(0,0,0,0.68)',

                    width: 'min(900px, calc(100vw - 40px))',

                    maxWidth: 900

                }

            }}

            PaperProps={{

                sx: {

                    bgcolor: `${dialogBg} !important`,

                    color: `${dialogText} !important`,

                    border: `1px solid ${strongBorder}`,

                    borderRadius: 1,

                    boxShadow: '0 22px 60px rgba(0,0,0,0.68)',

                    width: 'min(900px, calc(100vw - 40px))',

                    maxWidth: 900

                }

            }}

        >

            <DialogTitle sx={{ px: 3.25, py: 2.4, fontWeight: 900, borderBottom: `1px solid ${strongBorder}`, fontSize: 20, color: dialogText, bgcolor: `${dialogBg} !important` }}>

                Configure "{strip.title}"

            </DialogTitle>

            <DialogContent dividers sx={{ borderColor: strongBorder, px: 3.25, py: 2.25, bgcolor: `${dialogBg} !important`, color: dialogText }}>

                <TextField

                    label="Track title"

                    value={draft.title}

                    onChange={(e) => setDraft(prev => ({ ...prev, title: e.target.value }))}

                    size="medium"

                    fullWidth

                    sx={{ ...fieldSx, mb: 2.25 }}

                />

                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.6 }}>

                    {draft.pens.map((pen, pi) => (

                        <Paper key={pi} elevation={0} sx={{ p: 1.5, bgcolor: rowBg, border: `1px solid ${strongBorder}`, borderRadius: 1, boxShadow: '0 4px 10px rgba(0,0,0,0.12)' }}>

                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.8, mb: 1.5 }}>

                                <IconButton

                                    size="small"

                                    onClick={() => updatePen(pi, { enabled: !pen.enabled })}

                                    sx={{ color: pen.enabled ? pen.color : mutedText }}

                                    title={pen.enabled ? 'Pen on' : 'Pen off'}

                                >

                                    <Box sx={{ width: 22, height: 22, borderRadius: 1, bgcolor: pen.enabled ? pen.color : 'transparent', border: `2px solid ${pen.color}` }} />

                                </IconButton>

                                <FormControl size="small" fullWidth>

                                    <ChannelSelect

                                        value={pen.channelId}

                                        onChange={(v) => onChannel(pi, v)}

                                        channels={channels}

                                        modbusOnly

                                        open={openSelectIndex === pi}

                                        onOpen={() => setOpenSelectIndex(pi)}

                                        onClose={() => setOpenSelectIndex(null)}

                                        sx={{

                                            color: dialogText,

                                            bgcolor: fieldBg,

                                            fontSize: 15,

                                            fontWeight: 500,

                                            borderRadius: 1,

                                            '& .MuiSelect-select': { py: 1.15, px: 1.5 },

                                            '& .MuiSvgIcon-root': { color: dialogText },

                                            '& .MuiOutlinedInput-notchedOutline': { borderColor: strongBorder },

                                            '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.42)' }

                                        }}

                                    />

                                </FormControl>

                                <IconButton size="small" onClick={() => removePen(pi)} sx={{ color: mutedText, p: 1 }} title="Remove pen">

                                    <Trash2 size={22} />

                                </IconButton>

                            </Box>

                            <Grid container spacing={1.3}>

                                <Grid item xs={12} sm={4}>

                                    <TextField

                                        label="Min" type="number" size="medium" fullWidth sx={fieldSx}

                                        value={pen.min}

                                        onChange={(e) => updatePen(pi, { min: Number(e.target.value) })}

                                    />

                                </Grid>

                                <Grid item xs={12} sm={4}>

                                    <TextField

                                        label="Max" type="number" size="medium" fullWidth sx={fieldSx}

                                        value={pen.max}

                                        onChange={(e) => updatePen(pi, { max: Number(e.target.value) })}

                                    />

                                </Grid>

                                <Grid item xs={12} sm={4}>

                                    <Box

                                        sx={{

                                            position: 'relative',

                                            minHeight: 55,

                                            border: `1px solid ${strongBorder}`,

                                            borderRadius: 1,

                                            bgcolor: fieldBg,

                                            px: 1,

                                            pt: 1.1,

                                            pb: 0.75

                                        }}

                                    >

                                        <Box

                                            sx={{

                                                position: 'absolute',

                                                top: -10,

                                                left: 12,

                                                px: 0.5,

                                                bgcolor: labelBg,

                                                color: mutedText,

                                                fontSize: 14,

                                                lineHeight: 1

                                            }}

                                        >

                                            Color

                                        </Box>

                                        <Box

                                            onClick={() => colorInputRefs.current[pi]?.click()}

                                            sx={{

                                                mt: 0.5,

                                                height: 28,

                                                borderRadius: 0.4,

                                                overflow: 'hidden',

                                                border: `1px solid ${strongBorder}`,

                                                bgcolor: '#334155',

                                                cursor: 'pointer',

                                                display: 'flex',

                                                alignItems: 'center',

                                                px: 0.7

                                            }}

                                        >

                                            <Box

                                                sx={{

                                                    width: '100%',

                                                    height: 18,

                                                    borderRadius: 0.2,

                                                    bgcolor: COLOR_RE.test(pen.color) ? pen.color : '#38bdf8'

                                                }}

                                            />

                                            <input

                                                ref={(el) => { colorInputRefs.current[pi] = el; }}

                                                type="color"

                                                value={COLOR_RE.test(pen.color) ? pen.color : '#38bdf8'}

                                                onChange={(e) => updatePen(pi, { color: e.target.value })}

                                                style={{ display: 'none' }}

                                            />

                                        </Box>

                                    </Box>

                                </Grid>

                            </Grid>

                        </Paper>

                    ))}

                </Box>

                <Button

                    startIcon={<Plus size={19} />}

                    onClick={addPen}

                    disabled={draft.pens.length >= MAX_PENS}

                    sx={{

                        mt: 2,

                        px: 1.6,

                        py: 0.9,

                        color: draft.pens.length >= MAX_PENS ? '#8b8b8b' : dialogText,

                        borderColor: strongBorder,

                        bgcolor: 'rgba(15, 23, 42, 0.18)',

                        fontSize: 14,

                        fontWeight: 700,

                        textTransform: 'uppercase',

                        '&:hover': { borderColor: '#8b949e', bgcolor: 'rgba(15, 23, 42, 0.28)' },

                        '&.Mui-disabled': { color: '#8b8b8b', borderColor: '#6b7280', bgcolor: 'rgba(15, 23, 42, 0.16)' }

                    }}

                    variant="outlined"

                    size="medium"

                >

                    Add Pen ({draft.pens.length}/{MAX_PENS})

                </Button>

            </DialogContent>

            <DialogActions sx={{ borderTop: `1px solid ${strongBorder}`, px: 3, py: 2, gap: 1.5, bgcolor: `${dialogBg} !important` }}>

                <Button onClick={onClose} sx={{ color: mutedText, fontSize: 18, px: 2.2 }}>Cancel</Button>

                <Button

                    variant="contained"

                    sx={{ bgcolor: '#17d7ef', color: '#001014', fontSize: 18, px: 2.8, py: 1.05, borderRadius: 1, fontWeight: 800, '&:hover': { bgcolor: '#22e7ff' } }}

                    onClick={() => { onSave(stripIndex, normalizeStrips([draft])[0]); onClose(); }}

                >

                    Apply

                </Button>

            </DialogActions>

        </Dialog>

    );

}



const EXPORT_RANGES = [

    { key: '15m', label: 'Last 15 Min', ms: 15 * 60 * 1000 },

    { key: '1h', label: 'Last 1 Hour', ms: 60 * 60 * 1000 },

    { key: '6h', label: 'Last 6 Hours', ms: 6 * 60 * 60 * 1000 },

    { key: '12h', label: 'Last 12 Hours', ms: 12 * 60 * 60 * 1000 },

    { key: '24h', label: 'Last 24 Hours', ms: 24 * 60 * 60 * 1000 },

    { key: '3d', label: 'Last 3 Days', ms: 3 * 24 * 60 * 60 * 1000 },

    { key: '7d', label: 'Last 7 Days', ms: 7 * 24 * 60 * 60 * 1000 },

    { key: '30d', label: 'Last 30 Days', ms: 30 * 24 * 60 * 60 * 1000 }

];

function CustomTimeRangeDialog({ open, onClose, value, onApply, surface, border, text, subText, accent }) {

    const now = Date.now();

    const [draft, setDraft] = useState(() => ({
        start: toDateTimeLocal(value?.start || now - 60 * 60 * 1000),
        stop: toDateTimeLocal(value?.stop || now)
    }));

    useEffect(() => {
        if (!open) return;
        const freshNow = Date.now();
        setDraft({
            start: toDateTimeLocal(value?.start || freshNow - 60 * 60 * 1000),
            stop: toDateTimeLocal(value?.stop || freshNow)
        });
    }, [open, value]);

    const valid = new Date(draft.stop).getTime() > new Date(draft.start).getTime();
    const dialogBg = '#4b5567';
    const dialogBorder = 'rgba(203, 213, 225, 0.22)';
    const fieldBg = '#586377';
    const fieldText = '#f8fafc';
    const fieldMuted = '#d7deea';

    return (
        <Dialog
            open={open}
            onClose={onClose}
            maxWidth="xs"
            fullWidth
            PaperProps={{ sx: { bgcolor: dialogBg, color: fieldText, border: `1px solid ${dialogBorder}`, borderRadius: 1 } }}
        >
            <DialogTitle sx={{ fontWeight: 900, borderBottom: `1px solid ${dialogBorder}`, bgcolor: dialogBg, color: fieldText }}>
                Custom Time Range
            </DialogTitle>
            <DialogContent sx={{ pt: 2.5, bgcolor: dialogBg }}>
                <Grid container spacing={2}>
                    <Grid item xs={12}>
                        <TextField
                            fullWidth
                            size="small"
                            type="datetime-local"
                            label="From"
                            value={draft.start}
                            onChange={(e) => setDraft(prev => ({ ...prev, start: e.target.value }))}
                            InputLabelProps={{ shrink: true }}
                            sx={{
                                '& .MuiInputBase-root': { color: fieldText, bgcolor: fieldBg },
                                '& .MuiInputLabel-root': { color: fieldMuted },
                                '& .MuiOutlinedInput-notchedOutline': { borderColor: dialogBorder },
                                '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' }
                            }}
                        />
                    </Grid>
                    <Grid item xs={12}>
                        <TextField
                            fullWidth
                            size="small"
                            type="datetime-local"
                            label="To"
                            value={draft.stop}
                            onChange={(e) => setDraft(prev => ({ ...prev, stop: e.target.value }))}
                            InputLabelProps={{ shrink: true }}
                            sx={{
                                '& .MuiInputBase-root': { color: fieldText, bgcolor: fieldBg },
                                '& .MuiInputLabel-root': { color: fieldMuted },
                                '& .MuiOutlinedInput-notchedOutline': { borderColor: dialogBorder },
                                '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' }
                            }}
                        />
                    </Grid>
                </Grid>
                {!valid && (
                    <Typography sx={{ color: '#fb7185', fontSize: '0.78rem', mt: 1.5, fontWeight: 700 }}>
                        To time must be after From time.
                    </Typography>
                )}
            </DialogContent>
            <DialogActions sx={{ borderTop: `1px solid ${dialogBorder}`, p: 1.5, bgcolor: dialogBg }}>
                <Button onClick={onClose} sx={{ color: fieldMuted }}>Cancel</Button>
                <Button
                    variant="contained"
                    disabled={!valid}
                    onClick={() => {
                        onApply({
                            startText: draft.start,
                            endText: draft.stop,
                            range: {
                                start: new Date(draft.start).getTime(),
                                stop: new Date(draft.stop).getTime()
                            }
                        });
                        onClose();
                    }}
                    sx={{ bgcolor: accent, color: '#001014', fontWeight: 900 }}
                >
                    Apply
                </Button>
            </DialogActions>
        </Dialog>
    );
}



function EdrExportDialog({ open, onClose, rows, channels, latestTimestamp }) {

    const [format, setFormat] = useState('xlsx');

    const [selected, setSelected] = useState([]);

    const [rangeKey, setRangeKey] = useState('1h');

    const [from, setFrom] = useState('');

    const [to, setTo] = useState('');



    useEffect(() => {

        if (open) setSelected(channels.slice(0, Math.min(5, channels.length)));

    }, [channels, open]);



    const exportRows = useMemo(() => {

        if (!rows.length) return [];

        const end = to ? new Date(to).getTime() : (latestTimestamp || Date.now());

        const pickedRange = EXPORT_RANGES.find(item => item.key === rangeKey);

        const start = from ? new Date(from).getTime() : end - (pickedRange?.ms || 60 * 60 * 1000);

        return rows.filter(row => Number.isFinite(row.timestamp) && row.timestamp >= start && row.timestamp <= end);

    }, [from, latestTimestamp, rangeKey, rows, to]);



    const toggleParam = (id) => {

        setSelected(prev => prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]);

    };

    const setAll = () => setSelected(channels);

    const clearAll = () => setSelected([]);



    const escapeCell = (value) => {

        if (value == null || Number.isNaN(value)) return '';

        const textValue = String(value);

        return /[",\n]/.test(textValue) ? `"${textValue.replace(/"/g, '""')}"` : textValue;

    };



    const tableRows = () => {

        const headers = ['timestamp', 'depth', ...selected];

        return {

            headers,

            rows: exportRows.map(row => headers.map(header => {

                if (header === 'timestamp') return row.timestamp ? new Date(row.timestamp).toISOString() : '';

                if (header === 'depth') return Number.isFinite(row.depth) ? row.depth : '';

                return row.values?.[header];

            }))

        };

    };



    const downloadBlob = (blob, filename) => {

        const url = URL.createObjectURL(blob);

        const link = document.createElement('a');

        link.href = url;

        link.download = filename;

        document.body.appendChild(link);

        link.click();

        link.remove();

        URL.revokeObjectURL(url);

    };



    const downloadPng = () => {

        const canvas = document.createElement('canvas');

        canvas.width = 1400;

        canvas.height = 820;

        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#050505';

        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#ffffff';

        ctx.font = 'bold 34px sans-serif';

        ctx.fillText('Electronic Drilling Recorder Export', 40, 58);

        ctx.strokeStyle = '#26313d';

        ctx.lineWidth = 1;

        for (let x = 80; x <= 1320; x += 155) {

            ctx.beginPath(); ctx.moveTo(x, 100); ctx.lineTo(x, 750); ctx.stroke();

        }

        for (let y = 120; y <= 740; y += 80) {

            ctx.beginPath(); ctx.moveTo(80, y); ctx.lineTo(1320, y); ctx.stroke();

        }

        const drawRows = exportRows.slice(-300);

        selected.slice(0, 6).forEach((id, seriesIndex) => {

            const color = PEN_COLORS[seriesIndex % PEN_COLORS.length];

            const meta = METRIC_LOOKUP.get(id);

            const min = meta?.defaultMin ?? 0;

            const max = meta?.defaultMax ?? 1;

            const range = max - min || 1;

            ctx.strokeStyle = color;

            ctx.lineWidth = 3;

            ctx.beginPath();

            let started = false;

            let prevTimestamp = null;

            drawRows.forEach((row, index) => {

                const raw = Number(row.values?.[id]);

                if (!Number.isFinite(raw)) {
                    started = false;
                    return;
                }

                const x = 80 + (index / Math.max(drawRows.length - 1, 1)) * 1240;

                const normalized = Math.max(0, Math.min(1, (raw - min) / range));

                const y = 740 - normalized * 620;

                const timestamp = Number(row.timestamp);

                const shouldBreak =
                    Number.isFinite(timestamp)
                    && Number.isFinite(prevTimestamp)
                    && (timestamp - prevTimestamp) > TELEMETRY_STALE_MS;

                if (!started || shouldBreak) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }

                prevTimestamp = Number.isFinite(timestamp) ? timestamp : prevTimestamp;

            });

            ctx.stroke();

            ctx.fillStyle = color;

            ctx.font = 'bold 22px sans-serif';

            ctx.fillText(channelLabel(id), 90 + (seriesIndex % 3) * 390, 790 + Math.floor(seriesIndex / 3) * 24);

        });

        canvas.toBlob(blob => {

            if (blob) downloadBlob(blob, `edr-graph-${Date.now()}.png`);

        }, 'image/png');

    };



    const handleDownload = () => {

        const data = tableRows();

        const stamp = new Date().toISOString().replace(/[:.]/g, '-');

        if (format === 'png') {

            downloadPng();

            onClose();

            return;

        }

        if (format === 'csv') {

            const csv = [data.headers.join(','), ...data.rows.map(row => row.map(escapeCell).join(','))].join('\n');

            downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `edr-export-${stamp}.csv`);

        } else {

            const html = `<table><thead><tr>${data.headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${data.rows.map(row => `<tr>${row.map(cell => `<td>${cell ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

            downloadBlob(new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' }), `edr-export-${stamp}.xls`);

        }

        onClose();

    };



    const exportBg = '#050505';

    const exportPanel = '#0d0d0d';

    const exportField = '#111827';

    const exportBorder = '#2b313a';

    const exportMuted = '#a7b0bd';



    const formatButtonSx = (active, color = '#22c55e') => ({

        flex: 1,

        minHeight: 68,

        borderRadius: 1,

        fontSize: 22,

        fontWeight: 900,

        color: active ? '#00140a' : exportMuted,

        bgcolor: active ? color : 'transparent',

        border: `1px solid ${active ? color : exportBorder}`,

        '&:hover': { bgcolor: active ? color : 'rgba(34,211,238,0.08)', borderColor: active ? color : '#22d3ee' }

    });



    return (

        <Dialog

            open={open}

            onClose={onClose}

            maxWidth="md"

            fullWidth

            sx={{

                '& .MuiDialog-paper': {

                    bgcolor: `${exportBg} !important`,

                    color: '#f8fafc',

                    borderRadius: 1,

                    border: `1px solid ${exportBorder}`,

                    boxShadow: '0 22px 70px rgba(0,0,0,0.82)',

                    maxWidth: 980

                }

            }}

            PaperProps={{ sx: { bgcolor: `${exportBg} !important`, color: '#f8fafc', borderRadius: 1, maxWidth: 980 } }}

        >

            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 3.2, py: 2.2, borderBottom: `1px solid ${exportBorder}`, bgcolor: `${exportPanel} !important` }}>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.2, fontSize: 38, fontWeight: 900 }}>

                    <Download color="#fbbf24" size={32} /> Export Data

                </Box>

                <IconButton onClick={onClose} sx={{ color: exportMuted, fontSize: 32 }}>x</IconButton>

            </DialogTitle>

            <DialogContent sx={{ px: 3.2, py: 3, bgcolor: `${exportBg} !important` }}>

                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.8 }}>Export Format</Typography>

                <Box sx={{ display: 'flex', gap: 2.5, mb: 4 }}>

                    <Button onClick={() => setFormat('xlsx')} sx={formatButtonSx(format === 'xlsx', '#22c55e')}>Excel (.XLS)</Button>

                    <Button onClick={() => setFormat('csv')} sx={formatButtonSx(format === 'csv', '#22d3ee')}>CSV (.CSV)</Button>

                    <Button onClick={() => setFormat('png')} sx={formatButtonSx(format === 'png', '#fbbf24')}>Graph (.PNG)</Button>

                </Box>



                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Select Parameters To Export</Typography>

                <Box sx={{ display: 'flex', gap: 1.2, mb: 1.5 }}>

                    <Button onClick={setAll} sx={{ color: '#e5e7eb', bgcolor: '#161b22', border: `1px solid ${exportBorder}`, fontWeight: 800 }}>Select All</Button>

                    <Button onClick={clearAll} sx={{ color: '#e5e7eb', bgcolor: '#161b22', border: `1px solid ${exportBorder}`, fontWeight: 800 }}>Deselect All</Button>

                </Box>

                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 0.7, bgcolor: exportPanel, border: `1px solid ${exportBorder}`, borderRadius: 1, p: 1.4, mb: 4 }}>

                    {channels.map(id => {

                        const active = selected.includes(id);

                        return (

                            <Button key={id} onClick={() => toggleParam(id)} sx={{ justifyContent: 'flex-start', gap: 1, color: active ? '#fbbf24' : exportMuted, border: active ? '1px solid rgba(251,191,36,0.55)' : '1px solid transparent', bgcolor: active ? 'rgba(251,191,36,0.12)' : 'transparent', fontSize: 17, fontWeight: 900, textTransform: 'uppercase' }}>

                                <Checkbox checked={active} sx={{ p: 0, color: '#7b8794', '&.Mui-checked': { color: '#fbbf24' } }} />

                                {channelLabel(id)}

                            </Button>

                        );

                    })}

                </Box>



                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Quick Select</Typography>

                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.2, mb: 4 }}>

                    {EXPORT_RANGES.map(item => (

                        <Button key={item.key} onClick={() => { setRangeKey(item.key); setFrom(''); setTo(''); }} sx={{ px: 2.5, py: 1.3, minWidth: 178, color: rangeKey === item.key && !from && !to ? '#000' : '#e5e7eb', bgcolor: rangeKey === item.key && !from && !to ? '#fbbf24' : 'transparent', border: `1px solid ${exportBorder}`, fontSize: 20, fontWeight: 800, '&:hover': { bgcolor: rangeKey === item.key ? '#fbbf24' : 'rgba(34,211,238,0.08)', borderColor: '#22d3ee' } }}>

                            {item.label}

                        </Button>

                    ))}

                </Box>



                <Typography sx={{ color: exportMuted, fontSize: 20, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 3, mb: 1.6 }}>Custom Date Range</Typography>

                <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2.5, mb: 4 }}>

                    <TextField label="From" type="datetime-local" value={from} onChange={e => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ '& .MuiInputLabel-root': { color: exportMuted }, '& .MuiInputBase-root': { color: '#f8fafc', bgcolor: exportField, fontSize: 20 }, '& .MuiOutlinedInput-notchedOutline': { borderColor: exportBorder }, '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' } }} />

                    <TextField label="To" type="datetime-local" value={to} onChange={e => setTo(e.target.value)} InputLabelProps={{ shrink: true }} sx={{ '& .MuiInputLabel-root': { color: exportMuted }, '& .MuiInputBase-root': { color: '#f8fafc', bgcolor: exportField, fontSize: 20 }, '& .MuiOutlinedInput-notchedOutline': { borderColor: exportBorder }, '& input::-webkit-calendar-picker-indicator': { filter: 'invert(1)' } }} />

                </Box>



                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, bgcolor: exportPanel, border: `1px solid ${exportBorder}`, borderRadius: 1, px: 3, py: 2.2, color: '#d1d5db', fontSize: 20 }}>

                    <Download size={24} color="#9ca3af" />

                    Will export <Box component="span" sx={{ color: '#fbbf24', fontWeight: 900 }}>{EXPORT_RANGES.find(item => item.key === rangeKey)?.label.toLowerCase() || 'selected range'}</Box>

                    of data for <Box component="span" sx={{ color: '#ffffff', fontWeight: 900 }}>{selected.length} selected parameters</Box>.

                </Box>

            </DialogContent>

            <DialogActions sx={{ px: 3.2, py: 2.8, gap: 2, bgcolor: `${exportBg} !important`, borderTop: `1px solid ${exportBorder}` }}>

                <Button onClick={onClose} sx={{ color: '#cbd5e1', fontSize: 20, fontWeight: 800 }}>Cancel</Button>

                <Button onClick={handleDownload} disabled={!selected.length} sx={{ bgcolor: '#22c55e', color: '#00140a', px: 4, py: 1.3, fontSize: 20, fontWeight: 900, '&:hover': { bgcolor: '#2ee66b' }, '&.Mui-disabled': { bgcolor: '#475569', color: '#94a3b8' } }}>

                    Download {format === 'xlsx' ? '.XLS' : format === 'csv' ? '.CSV' : '.PNG'}

                </Button>

            </DialogActions>

        </Dialog>

    );

}



// ---------------------------------------------------------------------------

// EdrView main

// ---------------------------------------------------------------------------



export function EdrView({

    mode = 'full',

    storageKey,

    defaultStrips = [],

    rightReadouts = [],

    channels = null,

    showToolbar = true,

    hmiStyle = false,

    forceDarkTheme = false

}) {

    const theme = useTheme();

    const isCompact = mode === 'compact';

    const hmiMode = hmiStyle && !isCompact;



    // HMI tokens force the full EDR page into the black strip-chart style used

    // in the Drillbit reference screen, regardless of the app-level MUI theme.

    const isDark = forceDarkTheme || hmiMode || theme.palette.mode === 'dark';

    const panelBg = hmiMode

        ? '#080808'

        : (forceDarkTheme ? '#253046' : theme.palette.background.paper);

    const chartBg = hmiMode

        ? '#000000'

        : (forceDarkTheme ? '#0a0e18' : (isDark ? 'rgba(0,0,0,0.55)' : 'rgba(15,23,42,0.04)'));

    const border = hmiMode

        ? '#242a33'

        : (forceDarkTheme ? '#42506a' : (isDark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.18)'));

    const gridColor = hmiMode

        ? 'rgba(91,103,121,0.28)'

        : (forceDarkTheme ? 'rgba(102,119,148,0.22)' : (isDark ? 'rgba(148,163,184,0.18)' : 'rgba(15,23,42,0.12)'));

    const text = hmiMode ? '#ffffff' : (forceDarkTheme ? '#ffffff' : theme.palette.text.primary);

    const subText = hmiMode ? '#a7b0bd' : (forceDarkTheme ? '#cbd5e1' : (theme.palette.text.secondary || (isDark ? '#94a3b8' : '#475569')));

    const accent = hmiMode ? '#22d3ee' : (forceDarkTheme ? '#38bdf8' : theme.palette.primary.main);



    const initial = useMemo(() => loadPersisted(storageKey, defaultStrips, rightReadouts), [storageKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const initialCache = useMemo(() => (storageKey ? EDR_VIEW_CACHE.get(storageKey) : null), [storageKey]);

    const [strips, setStrips] = useState(initial.strips);

    const [indexMode, setIndexMode] = useState(hmiMode ? 'time' : initial.indexMode);

    // Configurable TOP readouts (full mode). Defaults to the rightReadouts prop.

    const [readouts, setReadouts] = useState(initial.readouts);



    const [timeWinIdx, setTimeWinIdx] = useState(isCompact ? 0 : (initial.timeWinIdx ?? DEFAULT_TIME_WINDOW_INDEX));

    const [depthSpanIdx, setDepthSpanIdx] = useState(initial.depthSpanIdx ?? DEFAULT_DEPTH_SPAN_INDEX);

    const [customStart, setCustomStart] = useState(initial.customStart || '');

    const [customEnd, setCustomEnd] = useState(initial.customEnd || '');

    const [customRange, setCustomRange] = useState(initial.customRange || null);

    const [customTimeOpen, setCustomTimeOpen] = useState(false);

    const [scrollOffset, setScrollOffset] = useState(0); // ms back in time, or m up in depth

    const [configStrip, setConfigStrip] = useState(null);

    const [exportOpen, setExportOpen] = useState(false);

    const [sharedCursorFrac, setSharedCursorFrac] = useState(null);



    const [data, setData] = useState(Array.isArray(initialCache?.data) ? initialCache.data : []); // [{ timestamp, depth, values:{channelId:value} }]
    // Keep the header/readout band independent from the history dataset. History
    // changes whenever a time button is selected, but the PLC snapshot must not
    // jump back to an older aggregated value while that query is loading.
    const [liveValues, setLiveValues] = useState({});
    const [daqChannels, setDaqChannels] = useState([]);
    // serverNow(), not Date.now(): if this PC's clock differs from the rig server's,
    // Date.now() makes fresh data look older than 10 s and the page reads STALE forever.
    const [nowMs, setNowMs] = useState(() => serverNow());
    const [telemetryMeta, setTelemetryMeta] = useState({
        sourceTime: null,
        serverTime: null,
        stale: true,
        transport: 'poll'
    });

    const dragRef = useRef(null);
    const cursorRafRef = useRef(0);
    const pendingCursorFracRef = useRef(null);



    const isLoadedRef = useRef(false);
    const realtimeConnectedRef = useRef(false);
    const lastRealtimeMessageAtRef = useRef(0);
    const latestPollInFlightRef = useRef(false);
    const latestPollSeqRef = useRef(0);
    const latestAcceptedTimestampRef = useRef(0);
    const persistedReadoutsRef = useRef(loadPersistedReadoutsOnly(storageKey));


    // Load EDR layout preferences from server (db_models.SystemPreference)

    useEffect(() => {

        if (!storageKey) {

            isLoadedRef.current = true;

            return;

        }

        getPreference(storageKey)

            .then(saved => {

                if (saved) {

                    const stripsNorm = normalizeStrips(saved.strips);

                    const readoutsNorm = Array.isArray(saved.readouts) ? normalizeReadouts(saved.readouts) : null;

                    if (stripsNorm.length) setStrips(stripsNorm);

                    if (saved.indexMode) setIndexMode(saved.indexMode);

                    if (readoutsNorm) setReadouts(readoutsNorm);

                    if (Number.isInteger(saved.timeWinIdx) && saved.timeWinIdx >= 0 && saved.timeWinIdx < TIME_WINDOWS.length) setTimeWinIdx(saved.timeWinIdx);

                    if (Number.isInteger(saved.depthSpanIdx) && saved.depthSpanIdx >= 0 && saved.depthSpanIdx < DEPTH_SPANS.length) setDepthSpanIdx(saved.depthSpanIdx);

                    if (typeof saved.customStart === 'string') setCustomStart(saved.customStart);

                    if (typeof saved.customEnd === 'string') setCustomEnd(saved.customEnd);

                    if (saved.customRange && Number.isFinite(saved.customRange.start) && Number.isFinite(saved.customRange.stop)) {

                        setCustomRange(saved.customRange);

                    }

                }

            })

            .catch(err => console.error("EDR: failed to load database preferences", err))

            .finally(() => {

                isLoadedRef.current = true;

            });

    }, [storageKey]);

    useEffect(() => {
        const timer = setInterval(() => {
            setNowMs(serverNow());
        }, 1000);

        return () => clearInterval(timer);
    }, []);

    const updateSharedCursor = useCallback((frac) => {
        pendingCursorFracRef.current = frac;
        if (cursorRafRef.current) return;
        cursorRafRef.current = requestAnimationFrame(() => {
            cursorRafRef.current = 0;
            setSharedCursorFrac(pendingCursorFracRef.current);
        });
    }, []);

    const clearSharedCursor = useCallback(() => {
        if (cursorRafRef.current) {
            cancelAnimationFrame(cursorRafRef.current);
            cursorRafRef.current = 0;
        }
        pendingCursorFracRef.current = null;
        setSharedCursorFrac(null);
    }, []);

    useEffect(() => () => {
        if (cursorRafRef.current) cancelAnimationFrame(cursorRafRef.current);
    }, []);



    useEffect(() => {

        let cancelled = false;

        getModbusDevices()

            .then(devices => {

                if (cancelled) return;

                const daq10 = Array.isArray(devices) ? devices.find(d => d.device_type === 'daq10') : null;

                const next = (daq10?.registers || [])

                    .filter(reg => reg?.field_name)

                    .map(reg => resolveDaqChannelMeta(reg.field_name, reg.label || reg.field_name, reg.unit || '', reg.max));

                setDaqChannels(next);

            })

            .catch(err => {

                console.error('EdrView: failed to load DAQ-10 modbus registers', err);

                setDaqChannels([]);

            });

        return () => { cancelled = true; };

    }, []);



    const daqChannelIds = useMemo(() => daqChannels.map(option => option.id), [daqChannels]);

    const configureChannels = daqChannels;

    const exportChannels = daqChannelIds;



    // Map legacy prefixed EDR IDs to raw DAQ-10 database registers

    useEffect(() => {

        if (!daqChannels.length) return;

        const allowed = new Set(daqChannelIds);

        const idMap = {

            'drilling.wob': 'WOB',

            'drilling.rop': 'ROP',

            'drilling.rpm': 'RPM',

            'drilling.torque': 'TORQUE',

            'drilling.tong_torque': 'TONG_TRQ',

            'drawworks.block_position': 'BH',

            'drawworks.hook_load': 'WOH',

            'mudpump.pressure': 'STP_PRS',

            'mudpump.spm': 'TOT_SPM',

            'mudpump.total_spm': 'TOT_SPM',

            'mudpump.pump_1_spm': 'MP1_SPM',

            'mudpump.pump_2_spm': 'MP2_SPM',

            'acs.block_position': 'BH',

            'drilling.bit_depth': 'BitDepth',

            'drilling.hole_depth': 'Depth',

            'wellhead.rig_air_pressure': 'RAP',

        };



        setStrips(prev => prev.map((strip, si) => ({

            ...strip,

            pens: strip.pens.map((pen, pi) => {

                if (allowed.has(pen.channelId)) {

                    const directMeta = daqChannels.find(c => c.id === pen.channelId);

                    if (directMeta && shouldApplyAutoRange(pen, directMeta)) {

                        return {

                            ...pen,

                            min: directMeta.defaultMin ?? pen.min ?? 0,

                            max: directMeta.defaultMax ?? pen.max ?? 1

                        };

                    }

                    return pen;

                }



                const mappedId = idMap[pen.channelId];

                if (mappedId && allowed.has(mappedId)) {

                    const next = daqChannels.find(c => c.id === mappedId);

                    return {

                        ...pen,

                        channelId: mappedId,

                        min: next?.defaultMin ?? pen.min ?? 0,

                        max: next?.defaultMax ?? pen.max ?? 1

                    };

                }



                const parts = pen.channelId.split('.');

                const prefixLess = parts[parts.length - 1];

                const matchedChan = daqChannels.find(c => c.id.toLowerCase() === prefixLess.toLowerCase());

                if (matchedChan && allowed.has(matchedChan.id)) {

                    return {

                        ...pen,

                        channelId: matchedChan.id,

                        min: matchedChan.defaultMin ?? pen.min ?? 0,

                        max: matchedChan.defaultMax ?? pen.max ?? 1

                    };

                }



                return pen; // Keep as-is rather than corrupting it with an arbitrary register

            })

        })));



        setReadouts(prev => {

            const source = prev.length ? prev : persistedReadoutsRef.current;

            const next = source.map((id) => {

                if (allowed.has(id)) return id;



                const mappedId = idMap[id];

                if (mappedId && allowed.has(mappedId)) return mappedId;



                const parts = String(id || '').split('.');

                const prefixLess = parts[parts.length - 1];

                const matchedChan = daqChannels.find(c => c.id.toLowerCase() === prefixLess.toLowerCase());

                return matchedChan && allowed.has(matchedChan.id) ? matchedChan.id : null;

            }).filter(Boolean);

            return next.length ? normalizeSelectableIds(next, daqChannels, MAX_READOUTS) : [];

        });

    }, [daqChannels, daqChannelIds]);



    // Persist strip config + index mode + readout selection (both local and database sync).

    useEffect(() => {

        if (!storageKey) return;

        try {

            const localPayload = {

                strips,

                indexMode,

                readouts,

                timeWinIdx,

                depthSpanIdx,

                customStart,

                customEnd,

                customRange
            };
            const sharedPayload = {
                indexMode,
                readouts,
                timeWinIdx,
                timeWindowKey: TIME_WINDOWS[timeWinIdx]?.range ?? TIME_WINDOWS[DEFAULT_TIME_WINDOW_INDEX]?.range,
                depthSpanIdx,
                depthSpanM: DEPTH_SPANS[depthSpanIdx]?.m ?? DEPTH_SPANS[DEFAULT_DEPTH_SPAN_INDEX]?.m,
                customStart,
                customEnd,
                customRange
            };

            localStorage.setItem(storageKey, JSON.stringify(localPayload));
            localStorage.setItem(GLOBAL_EDR_PREFS_KEY, JSON.stringify(sharedPayload));

            

            // Save layout server-side for every authenticated browser user so EDR

            // selections stay synced across remote PCs.

            if (isLoadedRef.current) {

                setPreference(storageKey, {

                    strips,

                    indexMode,

                    readouts,

                    timeWinIdx,

                    depthSpanIdx,

                    customStart,

                    customEnd,

                    customRange

                })

                    .catch(e => console.error("Failed to sync layout to database", e));

            }

        } catch (e) { /* best effort */ }

    }, [storageKey, strips, indexMode, readouts, timeWinIdx, depthSpanIdx, customStart, customEnd, customRange]);



    useEffect(() => {

        if (!storageKey) return;

        EDR_VIEW_CACHE.set(storageKey, {

            data,

            strips,

            readouts,

            indexMode,

            timeWinIdx,

            depthSpanIdx,

            customStart,

            customEnd,

            customRange

        });

        persistedReadoutsRef.current = Array.isArray(readouts) ? readouts : [];

    }, [storageKey, data, strips, readouts, indexMode, timeWinIdx, depthSpanIdx, customStart, customEnd, customRange]);



    // Set of channels we need to fetch (all pens + readouts + depth band).

    const neededChannels = useMemo(() => {

        const set = new Set([HOLE_DEPTH_METRIC, BIT_DEPTH_METRIC]);

        strips.forEach(s => s.pens.forEach(p => set.add(p.channelId)));

        if (!isCompact && !hmiMode) readouts.forEach(id => set.add(id));

        return Array.from(set);

    }, [strips, readouts, isCompact, hmiMode]);

    // Limit historian reads to the fields currently rendered. Asking InfluxDB
    // for every DAQ register can make restored 24-hour history time out.
    const historyChannels = neededChannels;



    const customRangeMs = customRange ? Math.max(60 * 1000, customRange.stop - customRange.start) : null;

    const timeWindowMs = customRangeMs ?? TIME_WINDOWS[timeWinIdx]?.ms ?? TIME_WINDOWS[0].ms;

    const timeRange = TIME_WINDOWS[timeWinIdx]?.range ?? '-15m';



    const makeZeroPoint = useCallback((timestamp) => {

        const values = {};

        historyChannels.forEach(id => { values[id] = null; });

        return { timestamp, depth: null, bitDepth: null, values };

    }, [historyChannels]);



    const makeZeroSeries = useCallback((anchorTs = null) => {
        const end = customRange ? customRange.stop : (Number.isFinite(anchorTs) ? anchorTs : Date.now());
        const start = customRange ? customRange.start : end - timeWindowMs;

        // A few anchors are enough for perfectly continuous horizontal zero lines.

        const mid = start + ((end - start) / 2);

        return [start, mid, end]

            .filter(ts => Number.isFinite(ts))

            .map(ts => makeZeroPoint(ts));

    }, [customRange, makeZeroPoint, timeWindowMs]);



    const normalizeHistoryRow = useCallback((row) => {

        const values = {};

        historyChannels.forEach(id => {
            values[id] = firstNumericValue(row, [id, ...(EDR_HISTORY_VALUE_ALIASES[id] || [])]);
        });
        applyDepthAliases(values, row);
        const rawTime = row?.timestamp ?? row?.time ?? row?._time;

        const timestamp = Number.isFinite(Number(rawTime)) ? Number(rawTime) : new Date(rawTime).getTime();

        const rawDepth = row?.[DEPTH_INDEX_METRIC] ?? row?.['drilling.bit_depth'] ?? row?.Depth ?? row?.BitDepth;

        return {

            timestamp,

            depth: numericOrNull(rawDepth),
            bitDepth: numericOrNull(values[BIT_DEPTH_METRIC] ?? row?.BitDepth ?? row?.['drilling.bit_depth']),
            values

        };

    }, [historyChannels]);



    const mergePoints = useCallback((existing, incoming) => {

        const bySecond = new Map();

        [...existing, ...incoming].forEach(p => {

            if (!Number.isFinite(p?.timestamp)) return;

            const secondKey = Math.floor(p.timestamp / 1000);
            bySecond.set(secondKey, {
                timestamp: p.timestamp,
                depth: numericOrNull(p.depth),
                values: { ...(p.values || {}) }
            });
        });

        const sortedPoints = Array.from(bySecond.values()).sort((a, b) => a.timestamp - b.timestamp);
        if (customRange) {

            return sortedPoints.filter(p => p.timestamp >= customRange.start && p.timestamp <= customRange.stop);

        }

        const cutoff = serverNow() - (TIME_WINDOWS[TIME_WINDOWS.length - 1].ms * 1.5);

        return sortedPoints.filter(p => p.timestamp >= cutoff);

    }, [customRange, historyChannels]);



    // ---- History seed (time mode) ----

    const historyReq = useRef(0);
    const historyCacheRef = useRef(new Map());
    const historyPrefetchRunRef = useRef(0);

    const fetchHistory = useCallback(async () => {

        const reqId = ++historyReq.current;
        const cacheKey = customRange
            ? `${customRange.start}:${customRange.stop}:${historyChannels.join(',')}`
            : `${timeRange}:${historyChannels.join(',')}`;
        const cached = historyCacheRef.current.get(cacheKey);

        // A recently visited time button should restore instantly. A short TTL
        // still lets the live history catch up without repeatedly querying Influx.
        if (cached && (Date.now() - cached.loadedAt) < 30 * 1000) {
            setData(cached.points);
            return;
        }

        try {

            let res;

            if (customRange) {

                const params = new URLSearchParams();

                params.set('start', new Date(customRange.start).toISOString());

                params.set('stop', new Date(customRange.stop).toISOString());

                params.set('metrics', historyChannels.join(','));
                // the server averages down to at most this many samples: a strip cannot draw more rows than it has
                // pixels, so a long custom range arrives display-ready instead of being thinned in the browser
                params.set('points', '1500');

                res = await axios.get(`/api/rig/history-range?${params.toString()}`, { timeout: 60000 });

            } else {

                const params = new URLSearchParams();

                params.set('range', timeRange);

                params.set('metrics', historyChannels.join(','));
                // Same display budget as a custom range: the server returns what the strip can draw.
                params.set('points', '1500');

                res = await axios.get(`/api/rig/history?${params.toString()}`, { timeout: 60000 });

            }

            if (reqId !== historyReq.current) return;

            const rows = Array.isArray(res.data) ? res.data : [];

            const next = rows
                .map(normalizeHistoryRow)
                .filter(r => Number.isFinite(r.timestamp))
                .filter(r => !isZeroedDisconnectedPoint(r.values, r.depth));
            if (!customRange && next.length) {
                latestAcceptedTimestampRef.current = Math.max(
                    latestAcceptedTimestampRef.current || 0,
                    next[next.length - 1].timestamp || 0
                );
            }
            historyCacheRef.current.set(cacheKey, { loadedAt: Date.now(), points: next });
            if (historyCacheRef.current.size > 16) {
                const oldestKey = historyCacheRef.current.keys().next().value;
                historyCacheRef.current.delete(oldestKey);
            }
            setData(next);
        } catch (err) {

            if (reqId !== historyReq.current) return;

            console.error('EdrView: failed to load history', err);

            setData(prev => prev);

        }

    }, [customRange, historyChannels, makeZeroSeries, mergePoints, normalizeHistoryRow, timeRange]);

    // Warm every standard time window after the active view has started. This
    // keeps range changes immediate while avoiding a burst of Influx queries.
    useEffect(() => {
        if (customRange || !historyChannels.length) return undefined;

        // Network clients do not pre-load the neighbouring time windows: that tripled the history traffic on every
        // visit. On the rig PC itself the data is local, so the instant range switch is kept there.
        if (!IS_LOCAL_PC) return undefined;
        const runId = ++historyPrefetchRunRef.current;
        let cancelled = false;
        const cacheChannels = historyChannels.join(',');

        const warmHistory = async () => {
            // Only the windows next to the selected one (one click away). Others load when chosen.
            const near = TIME_WINDOWS.filter((_, i) => Math.abs(i - timeWinIdx) === 1);
            for (const option of near) {
                if (cancelled || runId !== historyPrefetchRunRef.current) return;

                const cacheKey = `${option.range}:${cacheChannels}`;
                const cached = historyCacheRef.current.get(cacheKey);
                if (cached && (Date.now() - cached.loadedAt) < 30 * 1000) continue;

                try {
                    const params = new URLSearchParams();
                    params.set('range', option.range);
                    params.set('metrics', cacheChannels);
                    params.set('points', '1500');
                    const res = await axios.get(`/api/rig/history?${params.toString()}`, { timeout: 60000 });
                    if (cancelled || runId !== historyPrefetchRunRef.current) return;

                    const points = (Array.isArray(res.data) ? res.data : [])
                        .map(normalizeHistoryRow)
                        .filter(row => Number.isFinite(row.timestamp))
                        .filter(row => !isZeroedDisconnectedPoint(row.values, row.depth));

                    historyCacheRef.current.set(cacheKey, { loadedAt: Date.now(), points });
                    if (historyCacheRef.current.size > 16) {
                        historyCacheRef.current.delete(historyCacheRef.current.keys().next().value);
                    }
                } catch {
                    // The active range continues to work even if a warm-up fails.
                }
            }
        };

        // Let the selected view and live-value request take priority first.
        const timer = setTimeout(() => { void warmHistory(); }, 1000);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [customRange, historyChannels, normalizeHistoryRow, timeWinIdx]);


    // ---- Live point ingestion (shared socket) ----

    const ingest = useCallback((payload, options = {}) => {
        if (typeof payload === 'string') {

            try {

                payload = JSON.parse(payload);

            } catch {

                return false;

            }

        }

        const tsRaw = payload?._meta?.ts
            ?? payload?._broadcast_time
            ?? payload?._time
            ?? payload?._source_time
            ?? payload?.time
            ?? payload?.timestamp;
        const parsedTs = Number.isFinite(Number(tsRaw)) ? Number(tsRaw) : new Date(tsRaw).getTime();

        const ts = Number.isFinite(parsedTs) ? parsedTs : Date.now();
        if (!customRange && !options.allowOlder && Number.isFinite(latestAcceptedTimestampRef.current) && latestAcceptedTimestampRef.current > 0 && ts < latestAcceptedTimestampRef.current) {
            return false;
        }
        if (!customRange) {
            setTelemetryMeta({
                sourceTime: payload?._source_time ?? payload?._time ?? ts,
                serverTime: payload?._server_time ?? Date.now(),
                stale: Boolean(payload?._stale),
                transport: options.transport || 'poll'
            });
        }
        const values = {};

        Object.keys(payload || {}).forEach(measurement => {

            const block = payload[measurement];

            if (block && typeof block === 'object') {

                Object.keys(block).forEach(field => {

                    const nextValue = numericOrNull(block[field]);
                    if (nextValue != null) values[`${measurement}.${field}`] = nextValue;
                });

            } else if (!measurement.startsWith('_')) {

                const nextValue = numericOrNull(block);
                const lastValue = numericOrNull(payload?._quality?.[measurement]?.last_value);
                if (nextValue != null) values[measurement] = nextValue;
                else if (lastValue != null) values[measurement] = lastValue;
            }

        });

        historyChannels.forEach(id => {

            if (id in values) values[id] = numericOrNull(values[id]);
        });
        applyDepthAliases(values);

        const depth = numericOrNull(values[DEPTH_INDEX_METRIC] ?? values['drilling.bit_depth'] ?? values.Depth ?? values.BitDepth);
        // Stale payloads still carry the last recorded sample. The readout labels it stale.
        if (Object.keys(values).length) {
            setLiveValues(values);
        }
        if (!customRange && Number.isFinite(ts)) {
            latestAcceptedTimestampRef.current = Math.max(latestAcceptedTimestampRef.current || 0, ts);
        }
        setData(prev => {
            if (!customRange && payload?._stale) {
                return prev;
            }

            const point = { timestamp: ts, depth, values };
            return mergePoints(prev, [point]);
        });

        return true;

    }, [customRange, historyChannels, mergePoints]);



    useEffect(() => {

        fetchHistory();

        getRigData()

            .then((latest) => {

                if (latest && Object.keys(latest).length) ingest(latest);

            })

            .catch(() => { /* non-fatal */ });



        let ws = null;

        let pingTimer = null;

        let reconnectTimer = null;

        let disposed = false;



        const closeSocket = () => {

            if (pingTimer) clearInterval(pingTimer);

            pingTimer = null;
            realtimeConnectedRef.current = false;
            if (ws) {

                ws.onclose = null;

                ws.onerror = null;

                ws.onmessage = null;

                ws.close();

            }

            ws = null;

        };



        const connectRealtime = () => {

            const url = getRealtimeWsUrl();

            if (!url || disposed) return;

            closeSocket();

            ws = new WebSocket(url);



            ws.onopen = () => {

                realtimeConnectedRef.current = true;
                ws?.send(JSON.stringify({ type: 'subscribe', channels: historyChannels }));

                pingTimer = setInterval(() => {

                    if (ws?.readyState === WebSocket.OPEN) {

                        ws.send(JSON.stringify({ type: 'ping' }));

                    }

                }, 25000);

            };



            ws.onmessage = (event) => {

                try {

                    const message = JSON.parse(event.data);

                    

                    // Listen to real-time EDR layout preference updates broadcasted from database

                    if (message?._type === 'preference_updated' && message.key === storageKey) {

                        const saved = message.value;

                        if (saved) {

                            const stripsNorm = normalizeStrips(saved.strips);

                            const readoutsNorm = Array.isArray(saved.readouts) ? normalizeReadouts(saved.readouts) : null;

                            if (stripsNorm.length) setStrips(stripsNorm);

                            if (saved.indexMode) setIndexMode(saved.indexMode);

                            if (readoutsNorm) setReadouts(readoutsNorm);

                            if (Number.isInteger(saved.timeWinIdx) && saved.timeWinIdx >= 0 && saved.timeWinIdx < TIME_WINDOWS.length) setTimeWinIdx(saved.timeWinIdx);

                            if (Number.isInteger(saved.depthSpanIdx) && saved.depthSpanIdx >= 0 && saved.depthSpanIdx < DEPTH_SPANS.length) setDepthSpanIdx(saved.depthSpanIdx);

                            if (typeof saved.customStart === 'string') setCustomStart(saved.customStart);

                            if (typeof saved.customEnd === 'string') setCustomEnd(saved.customEnd);

                            if (saved.customRange && Number.isFinite(saved.customRange.start) && Number.isFinite(saved.customRange.stop)) {

                                setCustomRange(saved.customRange);

                            }

                        }

                        return;

                    }



                    if (message?.type && message.type !== 'realtime_data') return;

                    lastRealtimeMessageAtRef.current = Date.now();
                    ingest(message, { transport: 'ws' });
                } catch {

                    // Ignore malformed keepalive/control frames.

                }

            };



            ws.onerror = () => {

                realtimeConnectedRef.current = false;
                ws?.close();

            };



            ws.onclose = () => {

                realtimeConnectedRef.current = false;
                closeSocket();

                if (!disposed) reconnectTimer = setTimeout(connectRealtime, 3000);

            };

        };



        // EDR is more stable on this rig when it uses the HTTP latest/history
        // path only; websocket reconnects can leave the strip chart frozen.
        // connectRealtime();


        return () => {

            disposed = true;

            if (reconnectTimer) clearTimeout(reconnectTimer);

            closeSocket();

        };

    }, [fetchHistory, historyChannels, ingest]);



    useEffect(() => {
        if (!customRange) return undefined;
        const timer = setInterval(() => {
            if (hasRecentRealtimeMessage(realtimeConnectedRef, lastRealtimeMessageAtRef)) return;
            fetchHistory();
        }, 3000);
        return () => clearInterval(timer);
    }, [customRange, fetchHistory]);


    useEffect(() => {
        if (customRange) return undefined;

        let disposed = false;

        const pollLatest = async () => {
            if (disposed || hasRecentRealtimeMessage(realtimeConnectedRef, lastRealtimeMessageAtRef)) return;
            if (latestPollInFlightRef.current) return;

            latestPollInFlightRef.current = true;
            const reqId = ++latestPollSeqRef.current;

            try {
                const latest = await getRigData();   // shared with the header poller (one live request per tab)
                if (disposed || reqId !== latestPollSeqRef.current) return;
                if (latest && Object.keys(latest).length) ingest(latest, { transport: 'poll' });
            } catch {
                // non-fatal; next poll will retry
            } finally {
                if (reqId === latestPollSeqRef.current) {
                    latestPollInFlightRef.current = false;
                }
            }
        };

        void pollLatest();

        const timer = setInterval(() => {
            void pollLatest();
        }, 1000);

        return () => {
            disposed = true;
            latestPollSeqRef.current += 1;
            latestPollInFlightRef.current = false;
            clearInterval(timer);
        };

    }, [customRange, ingest]);

    // ---- Compute index domain + samples for the SVG ----
    const sorted = data; // already time-sorted

    const freshestSampleTs = useMemo(() => {
        for (let i = sorted.length - 1; i >= 0; i -= 1) {
            if (Number.isFinite(sorted[i]?.timestamp)) return sorted[i].timestamp;
        }
        return null;
    }, [sorted]);


    // Two independent signals say whether data is live:

    //  - the server's own _stale flag, judged on the rig clock against its own samples;

    //  - the age of the newest sample this browser holds.

    // A network client's history lags behind the rig PC's, so the second signal alone

    // reported STALE and blanked every readout while data was arriving normally.

    // Only call it stale when NEITHER signal says fresh.

    const isStaleData = useMemo(() => {

        if (customRange) return false;

        const serverSaysFresh = telemetryMeta.sourceTime != null && telemetryMeta.stale === false;

        const sampleIsFresh = Number.isFinite(freshestSampleTs)

            && (nowMs - freshestSampleTs) <= TELEMETRY_STALE_MS;

        return !serverSaysFresh && !sampleIsFresh;

    }, [customRange, freshestSampleTs, nowMs, telemetryMeta]);

    const displaySorted = useMemo(() => sorted, [sorted]);

    const maxDepth = useMemo(() => displaySorted.reduce((m, p) => (
        Number.isFinite(p.depth) ? Math.max(m, p.depth) : m
    ), 0), [displaySorted]);


    const { indexDomain, samples } = useMemo(() => {

        if (indexMode === 'depth') {

            // Bin samples into depth buckets; keep last sample per bin.

            const bins = new Map();

            displaySorted.forEach(p => {
                if (!Number.isFinite(p.depth)) return;
                const key = Math.round(p.depth / DEPTH_BIN_M);
                bins.set(key, { depth: key * DEPTH_BIN_M, timestamp: p.timestamp, values: p.values });
            });
            const binned = Array.from(bins.values()).sort((a, b) => a.depth - b.depth);

            const span = DEPTH_SPANS[depthSpanIdx]?.m ?? 100;

            // Bottom of window = deepest minus scroll; depth increases downward.

            const bottom = Math.max(span, maxDepth - scrollOffset);

            const top = bottom - span;

            return {

                indexDomain: [top, bottom],

                samples: binned.filter(p => p.depth >= top && p.depth <= bottom)

            };

        }

        // Time mode: in live view the window follows the real current clock so
        // the axis keeps moving and PLC-disconnected periods show as a true gap.
        const bottom = (customRange ? customRange.stop : nowMs) - scrollOffset;
        const top = bottom - timeWindowMs;
        return {
            indexDomain: [top, bottom],
            samples: displaySorted.filter(p => p.timestamp >= top && p.timestamp <= bottom)
        };
    }, [customRange, displaySorted, indexMode, depthSpanIdx, maxDepth, nowMs, scrollOffset, timeWindowMs]);


    const paddedSamples = useMemo(() => (
        padSamplesToDomain(samples, indexMode, indexDomain)
    ), [samples, indexMode, indexDomain]);

    const latestValues = useMemo(() => (samples.length ? samples[samples.length - 1].values : {}), [samples]);

    const liveLatestValues = useMemo(() => {
        if (isStaleData) {
            // Keep the last recorded sample on screen. A missing sample stays blank;
            // a stale sample is labeled stale by the readout, never shown as live.
            if (samples.length) return samples[samples.length - 1].values || {};
            // The selected window can be empty while the last recorded sample is still known.
            if (Object.keys(liveValues).length) return liveValues;
            const blanks = {};
            historyChannels.forEach(id => { blanks[id] = null; });
            return blanks;
        }

        // Prefer the latest PLC response. The chart data may represent a
        // selected historical range and must not make the top band flicker.
        return Object.keys(liveValues).length ? liveValues : latestValues;
    }, [historyChannels, isStaleData, latestValues, liveValues, samples]);




    // ---- Index axis ticks ----

    const axisTicks = useMemo(() => {

        const [a, b] = indexDomain;

        const count = 6;

        const showDate = indexMode === 'time' && Math.abs(b - a) >= 24 * 60 * 60 * 1000;

        return Array.from({ length: count + 1 }, (_, i) => {

            const frac = i / count;

            const v = a + frac * (b - a);

            const label = indexMode === 'depth'

                ? `${Math.round(v)}`

                : showDate

                    ? fmtAxisDateTime(v)

                    : new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

            return { frac, label };

        });

    }, [indexDomain, indexMode]);



    // ---- Scroll handlers ----

    // One "page" of the visible window; a single rail click moves a half-window.

    const windowLen = indexMode === 'depth'

        ? (DEPTH_SPANS[depthSpanIdx]?.m ?? 100)

        : timeWindowMs;

    const scrollStep = windowLen * 0.5;            // single rail click = half window

    // Smaller increments for continuous (wheel / press-and-hold) scrolling so the

    // motion is smooth rather than jumpy.

    const wheelStep = windowLen * 0.12;            // per wheel notch

    const holdStep = windowLen * 0.06;             // per rAF tick while a button is held



    // Clamp helper: offset can never go below 0 — that is the live edge, so we

    // never scroll into the future. (Scrolling back is bounded by the buffer.)

    const clampOffset = useCallback((next) => Math.max(0, next), []);



    const scrollByAmount = useCallback((delta) => {

        // delta > 0 = back into history (older/shallower); < 0 = toward live.

        setScrollOffset(o => clampOffset(o + delta));

    }, [clampOffset]);



    const scrollBack = useCallback(() => scrollByAmount(scrollStep), [scrollByAmount, scrollStep]);   // older / shallower

    const scrollFwd = useCallback(() => scrollByAmount(-scrollStep), [scrollByAmount, scrollStep]);    // newer / deeper



    // --- Mouse-wheel continuous scroll (non-passive so we can preventDefault) ---

    const stripAreaRef = useRef(null);

    const wheelStepRef = useRef(wheelStep);

    wheelStepRef.current = wheelStep;

    useEffect(() => {

        const el = stripAreaRef.current;

        if (!el) return undefined;

        const onWheel = (e) => {

            // Block the page from scrolling while the pointer is over the strips.

            e.preventDefault();

            // wheel up (deltaY < 0) => back into history; wheel down => toward live.

            const dir = e.deltaY < 0 ? 1 : -1;

            setScrollOffset(o => clampOffset(o + dir * wheelStepRef.current));

        };

        el.addEventListener('wheel', onWheel, { passive: false });

        return () => el.removeEventListener('wheel', onWheel);

    }, [clampOffset]);

    useEffect(() => {

        const onDocumentPointerMove = (e) => {

            const el = stripAreaRef.current;

            if (!el) return;

            const rect = el.getBoundingClientRect();

            const withinX = e.clientX >= rect.left && e.clientX <= rect.right;

            const withinY = e.clientY >= rect.top && e.clientY <= rect.bottom;

            if (!withinX || !withinY) {

                clearSharedCursor();

            }

        };

        window.addEventListener('pointermove', onDocumentPointerMove, true);

        return () => window.removeEventListener('pointermove', onDocumentPointerMove, true);

    }, [clearSharedCursor]);



    // --- Press-and-hold continuous scroll on the rail buttons ---

    // While held, repeat a small step each animation frame; a plain click still

    // performs exactly one half-window step (handled by the rail's onClick).

    const holdRafRef = useRef(0);

    const heldMovedRef = useRef(false); // did the hold actually scroll continuously?

    const holdStepRef = useRef(holdStep);

    holdStepRef.current = holdStep;

    const startHold = useCallback((dir) => {

        if (holdRafRef.current) return;

        heldMovedRef.current = false;

        let frames = 0;

        const tick = () => {

            frames += 1;

            // brief grace period so a quick click is handled solely by onClick

            if (frames > 12) {

                heldMovedRef.current = true;

                setScrollOffset(o => clampOffset(o + dir * holdStepRef.current));

            }

            holdRafRef.current = requestAnimationFrame(tick);

        };

        holdRafRef.current = requestAnimationFrame(tick);

    }, [clampOffset]);

    const stopHold = useCallback(() => {

        if (holdRafRef.current) { cancelAnimationFrame(holdRafRef.current); holdRafRef.current = 0; }

    }, []);

    useEffect(() => () => { if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current); }, []);



    // Rail click = one step, BUT swallow the click that ends a press-and-hold so

    // releasing after a continuous scroll doesn't tack on an extra half-window jump.

    const clickBack = useCallback(() => {

        if (heldMovedRef.current) { heldMovedRef.current = false; return; }

        scrollBack();

    }, [scrollBack]);

    const clickFwd = useCallback(() => {

        if (heldMovedRef.current) { heldMovedRef.current = false; return; }

        scrollFwd();

    }, [scrollFwd]);



    // Drag on the axis to scroll.

    const onAxisPointerDown = (e) => {

        dragRef.current = { y: e.clientY, offset: scrollOffset };

        e.currentTarget.setPointerCapture?.(e.pointerId);

    };

    const onAxisPointerMove = (e) => {

        if (!dragRef.current) return;

        const dy = e.clientY - dragRef.current.y;

        const el = e.currentTarget;

        const pxH = el.clientHeight || 1;

        const [a, b] = indexDomain;

        const perPx = (b - a) / pxH;

        // dragging DOWN reveals older data (increase offset)

        const next = dragRef.current.offset + dy * perPx;

        setScrollOffset(Math.max(0, next));

    };

    const onAxisPointerUp = () => { dragRef.current = null; };



    const updateStrip = useCallback((index, nextStrip) => {

        setStrips(prev => prev.map((s, i) => (i === index ? nextStrip : s)));

    }, []);



    const liveAtBottom = scrollOffset <= (indexMode === 'depth' ? 0.01 : 1000);

    const jumpToLive = useCallback(() => setScrollOffset(0), []);



    // ---------------- Render ----------------



    const axisWidth = isCompact ? 44 : 56;

    const bottomH = isCompact ? 64 : 96;          // fixed variables-block height

    const headerH = isCompact ? 22 : 26;          // per-strip header row height

    // Top/bottom offsets so the index axis, scroll rails and left depth band line

    // up with the chart area: top offset = strip header height, bottom = variables block.

    const railTop = headerH + 4;

    const railBottom = bottomH + 4;

    const showLeftDepth = !isCompact;

    const showTopReadouts = !hmiMode && !isCompact && readouts.length > 0;



    const holeDepthVal = firstNumericValue(
        liveLatestValues,
        [HOLE_DEPTH_METRIC, 'Depth', 'DEPTH', 'HoleDepth', 'HOLE_DEPTH']
    );

    const bitDepthVal = firstNumericValue(
        liveLatestValues,
        [BIT_DEPTH_METRIC, 'BitDepth', 'BITDEPTH', 'BIT_DEPTH', 'Bit_Position', 'BIT_POSITION']
    );



    return (

        <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, color: text, pb: '52px' }}>

            {/* Toolbar */}

            {showToolbar && (

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 1.4 }}>

                <ToggleButtonGroup

                    size="small"

                    exclusive

                    value={indexMode}

                    onChange={(_, v) => v && setIndexMode(v)}

                    sx={{

                        '& .MuiToggleButton-root': {

                            color: hmiMode ? '#dbeafe' : subText,

                            borderColor: border,

                            px: hmiMode ? 1.7 : 1.25,

                            py: hmiMode ? 0.75 : 0.4,

                            textTransform: 'none',

                            fontWeight: 900,

                            fontSize: hmiMode ? 14 : undefined,

                            bgcolor: hmiMode ? '#050505' : 'transparent'

                        },

                        '& .Mui-selected': {

                            color: `${hmiMode ? '#001014' : accent} !important`,

                            bgcolor: `${hmiMode ? accent : `${accent}22`} !important`

                        }

                    }}

                >

                    <ToggleButton value="time"><Clock size={15} style={{ marginRight: 6 }} /> Time</ToggleButton>

                    <ToggleButton value="depth"><Ruler size={15} style={{ marginRight: 6 }} /> Depth</ToggleButton>

                </ToggleButtonGroup>



                <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>

                    {indexMode === 'time' && (

                        <>

                            <IconButton

                                size="small"

                                onClick={() => {

                                    if (customRange) setCustomRange(null);

                                    setScrollOffset(0);
                                    setTimeWinIdx(prev => Math.max(0, prev - 1));

                                }}

                                disabled={timeWinIdx <= 0}

                                sx={{

                                    color: hmiMode ? '#dbeafe' : subText,

                                    border: `1px solid ${border}`,

                                    borderRadius: 1,

                                    bgcolor: hmiMode ? '#050505' : 'transparent',

                                    p: hmiMode ? 0.8 : 0.55

                                }}

                            >

                                <Plus size={15} />

                            </IconButton>

                            <IconButton

                                size="small"

                                onClick={() => {

                                    if (customRange) setCustomRange(null);

                                    setScrollOffset(0);
                                    setTimeWinIdx(prev => Math.min(TIME_WINDOWS.length - 1, prev + 1));

                                }}

                                disabled={timeWinIdx >= TIME_WINDOWS.length - 1}

                                sx={{

                                    color: hmiMode ? '#dbeafe' : subText,

                                    border: `1px solid ${border}`,

                                    borderRadius: 1,

                                    bgcolor: hmiMode ? '#050505' : 'transparent',

                                    p: hmiMode ? 0.8 : 0.55

                                }}

                            >

                                <Minus size={15} />

                            </IconButton>

                        </>

                    )}

                    {(indexMode === 'time' ? TIME_WINDOWS : DEPTH_SPANS).map((opt, i) => {

                        const active = indexMode === 'time' ? (!customRange && i === timeWinIdx) : i === depthSpanIdx;

                        return (

                            <Button

                                key={opt.label}

                                size="small"

                                onClick={() => {

                                    if (indexMode === 'time') {

                                        setCustomRange(null);

                                        setScrollOffset(0);
                                        setTimeWinIdx(i);

                                    } else {

                                        setDepthSpanIdx(i);

                                    }

                                }}

                                sx={{

                                    minWidth: 36, px: 0.75, textTransform: 'none', fontWeight: 800,

                                    fontSize: hmiMode ? 14 : undefined,

                                    minHeight: hmiMode ? 34 : undefined,

                                    color: active ? (hmiMode ? '#001014' : theme.palette.getContrastText(accent)) : (hmiMode ? '#dbeafe' : subText),

                                    bgcolor: active ? accent : 'transparent',

                                    border: `1px solid ${border}`,

                                    '&:hover': { bgcolor: active ? accent : `${accent}18` }

                                }}

                            >

                                {opt.label}

                            </Button>

                        );

                    })}

                </Box>



                {indexMode === 'time' && (

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, ml: 0.5 }}>

                        <Button

                            size="small"

                            onClick={() => setCustomTimeOpen(true)}

                            sx={{

                                minHeight: hmiMode ? 34 : 32,

                                px: 1.2,

                                textTransform: 'uppercase',

                                fontWeight: 900,

                                fontSize: hmiMode ? 12 : undefined,

                                color: customRange ? '#001014' : (hmiMode ? '#dbeafe' : subText),

                                bgcolor: customRange ? accent : 'transparent',

                                border: `1px solid ${customRange ? accent : border}`,

                                '&:hover': { bgcolor: customRange ? accent : `${accent}18` }

                            }}

                        >

                            Custom

                        </Button>

                    </Box>

                )}



                <Box sx={{ flex: 1 }} />



                <Button

                    size="small"

                    onClick={() => setExportOpen(true)}

                    startIcon={<Download size={18} />}

                    sx={{

                        textTransform: 'uppercase',

                        fontWeight: 900,

                        fontSize: hmiMode ? 14 : undefined,

                        py: hmiMode ? 0.8 : 0.2,

                        px: hmiMode ? 1.5 : 1,

                        color: hmiMode ? '#dbeafe' : subText,

                        border: `1px solid ${border}`,

                        bgcolor: hmiMode ? '#050505' : 'transparent',

                        '&:hover': { color: accent, borderColor: accent, bgcolor: `${accent}12` }

                    }}

                >

                    Export

                </Button>



                {/* LIVE indicator + jump-to-live affordance. Scrolling lives on the side rails. */}

                {liveAtBottom ? (

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>

                        <Radio size={13} color={isStaleData ? '#f59e0b' : '#22c55e'} />
                        <Typography sx={{ color: isStaleData ? '#f59e0b' : '#22c55e', fontSize: '0.72rem', fontWeight: 900, letterSpacing: 0.5 }}>
                            {isStaleData ? (samples.length ? 'PLC DISCONNECTED · STALE DATA' : 'NO SAMPLES IN THIS WINDOW · LAST RECORDED READINGS') : 'LIVE'}
                        </Typography>
                    </Box>

                ) : (

                    <MuiTooltip title="Jump to live">

                        <Button

                            size="small"

                            onClick={jumpToLive}

                            startIcon={<Radio size={13} />}

                            sx={{

                                textTransform: 'none', fontWeight: 800, py: 0.2, px: 1,

                                color: subText, border: `1px solid ${border}`,

                                '&:hover': { color: '#22c55e', borderColor: '#22c55e' }

                            }}

                        >

                            {indexMode === 'depth'

                                ? `${Math.round(indexDomain[0])}–${Math.round(indexDomain[1])} m · live`

                                : 'Scrolled back · live'}

                        </Button>

                    </MuiTooltip>

                )}

            </Box>

            )}

            {/* Top band (full mode): left depth tiles spacer + configurable readout row. */}

            {showTopReadouts && (

                <Box sx={{ display: 'flex', alignItems: 'stretch', gap: 0.75, mb: 1 }}>

                    {showLeftDepth && (

                        /* Spacer aligning the top readout row with the strips column:

                           depth track (132) + gap + left scroll rail (~30) + gap. */

                        <Box sx={{ flex: hmiMode ? '0 0 246px' : '0 0 176px', display: 'flex', alignItems: 'center', gap: 0.6, pl: 0.5 }}>

                            <Gauge size={16} color={subText} />

                            <Typography sx={{ color: subText, fontSize: '0.66rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.5 }}>

                                Depth

                            </Typography>

                        </Box>

                    )}

                    <Box sx={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'stretch', gap: 0.75, overflowX: 'auto' }}>

                        {readouts.map((id) => (

                            <ReadoutTile

                                key={id}

                                id={id}

                                value={liveLatestValues?.[id]}

                                stale={isStaleData}

                                surface={panelBg}

                                border={border}

                                text={text}

                                subText={subText}

                                accent={accent}

                            />

                        ))}

                    </Box>

                    <Box sx={{ flex: '0 0 auto', display: 'flex', alignItems: 'center' }}>

                        <ReadoutsConfig

                            value={readouts}

                            onChange={setReadouts}

                            channels={configureChannels}

                            surface={panelBg}

                            border={border}

                            text={text}

                            subText={subText}

                            accent={accent}

                        />

                    </Box>

                </Box>

            )}

            {/* When no readouts selected, still expose the config control (full mode). */}

            {!hmiMode && !isCompact && readouts.length === 0 && (

                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mb: 1 }}>

                    <ReadoutsConfig

                        value={readouts}

                        onChange={setReadouts}

                        channels={configureChannels}

                        surface={panelBg}

                        border={border}

                        text={text}

                        subText={subText}

                        accent={accent}

                    />

                </Box>

            )}



            {/* Strip area */}

            <Box
                ref={stripAreaRef}
                onPointerLeave={clearSharedCursor}
                sx={{ flex: '1 1 auto', minHeight: 0, display: 'flex', gap: 0.75 }}
            >

                {/* Leftmost DEPTH track (full mode): header + depth-axis chart band + HOLE/BIT

                    depth bottom block, all sharing the strips' row metrics so it aligns exactly.

                    The depth/time axis is folded into this track's chart band. */}

                {showLeftDepth ? (

                    <DepthTrack

                        indexMode={indexMode}

                        indexDomain={indexDomain}

                        axisTicks={axisTicks}

                        samples={samples}

                        maxDepth={maxDepth}

                        holeDepthVal={holeDepthVal}

                        bitDepthVal={bitDepthVal}

                        headerH={headerH}

                        bottomH={bottomH}

                        chartBg={chartBg}

                        panelBg={panelBg}

                        border={border}

                        gridColor={gridColor}

                        text={text}

                        subText={subText}

                        accent={accent}

                        onPointerDown={onAxisPointerDown}

                        onPointerMove={onAxisPointerMove}

                        onPointerUp={onAxisPointerUp}

                    />

                ) : (

                    /* Compact mode: keep the slim standalone index axis (no depth track). */

                    <Box

                        onPointerDown={onAxisPointerDown}

                        onPointerMove={onAxisPointerMove}

                        onPointerUp={onAxisPointerUp}

                        onPointerLeave={onAxisPointerUp}

                        sx={{

                            flex: `0 0 ${axisWidth}px`,

                            bgcolor: panelBg,

                            border: `1px solid ${border}`,

                            borderRadius: 1,

                            position: 'relative',

                            cursor: 'ns-resize',

                            userSelect: 'none',

                            touchAction: 'none',

                            mt: `${railTop}px`,

                            mb: `${railBottom}px`

                        }}

                    >

                        <Typography sx={{ position: 'absolute', top: 4, left: 0, right: 0, textAlign: 'center', fontSize: '0.6rem', fontWeight: 800, color: subText, textTransform: 'uppercase' }}>

                            {indexMode === 'depth' ? 'm' : 'time'}

                        </Typography>

                        {axisTicks.map((t, i) => (

                            <Box key={i} sx={{ position: 'absolute', left: 0, right: 0, top: `${t.frac * 100}%`, transform: 'translateY(-50%)', px: 0.25 }}>

                                <Typography sx={{ fontSize: '0.55rem', color: subText, textAlign: 'center', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>

                                    {t.label}

                                </Typography>

                            </Box>

                        ))}

                    </Box>

                )}



                {/* LEFT scroll rail */}

                <ScrollRail

                    onUp={clickBack}

                    onDown={clickFwd}

                    onHoldUp={() => startHold(1)}

                    onHoldDown={() => startHold(-1)}

                    onHoldStop={stopHold}

                    upTip={indexMode === 'depth' ? 'Shallower' : 'Older'}

                    downTip={indexMode === 'depth' ? 'Deeper' : 'Newer'}

                    downDisabled={liveAtBottom}

                    text={text}

                    border={border}

                    top={railTop}

                    bottom={railBottom}

                />



                {/* Strips */}

                <Box sx={{ flex: 1, minWidth: 0, display: 'flex', gap: 0.75 }}>

                    {strips.map((strip, si) => (

                        <Box key={si} sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>

                            {/* header */}

                            <Box sx={{ height: headerH, display: 'flex', alignItems: 'center', gap: 0.5, mb: '4px' }}>

                                <Typography sx={{ flex: 1, minWidth: 0, color: text, fontSize: isCompact ? '0.66rem' : '0.74rem', fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>

                                    {strip.title}

                                </Typography>

                                <IconButton size="small" onClick={() => setConfigStrip(si)} sx={{ color: subText, p: 0.25 }} title="Configure track">

                                    <Settings size={isCompact ? 13 : 15} />

                                </IconButton>

                            </Box>

                            {/* chart */}

                            <Box sx={{ flex: '1 1 auto', minHeight: 0, bgcolor: chartBg, border: `1px solid ${border}`, borderRadius: 1, overflow: 'visible' }}>

                                <StripChart

                                    strip={strip}

                                    samples={samples}

                                    indexMode={indexMode}

                                    indexDomain={indexDomain}

                                    accentColor={accent}

                                    gridColor={gridColor}

                                    axisTextColor={subText}

                                    surface={panelBg}

                                    border={border}

                                    subText={subText}

                                    textColor={text}

                                    cursorFrac={sharedCursorFrac}

                                    onCursorMove={updateSharedCursor}

                                    onCursorLeave={clearSharedCursor}

                                    fallbackTooltipValues={liveLatestValues}

                                    includeCursorDate={Boolean(customRange) || (TIME_WINDOWS[timeWinIdx]?.ms >= 24 * 60 * 60 * 1000)}

                                />

                            </Box>

                            {/* fixed-height variables block */}

                            <StripVariables

                                strip={strip}

                                latest={liveLatestValues}

                                compact={isCompact}

                                surface={panelBg}

                                border={border}

                                subText={subText}

                            />

                        </Box>

                    ))}

                </Box>



                {/* RIGHT scroll rail (mirror of the left) — full mode only; compact keeps a single control. */}

                {!isCompact && (

                    <ScrollRail

                        onUp={clickBack}

                        onDown={clickFwd}

                        onHoldUp={() => startHold(1)}

                        onHoldDown={() => startHold(-1)}

                        onHoldStop={stopHold}

                        upTip={indexMode === 'depth' ? 'Shallower' : 'Older'}

                        downTip={indexMode === 'depth' ? 'Deeper' : 'Newer'}

                        downDisabled={liveAtBottom}

                        text={text}

                        border={border}

                        top={railTop}

                        bottom={railBottom}

                    />

                )}

            </Box>



            {/* Per-strip config dialog */}

            {configStrip != null && (

                <StripConfigDialog

                    open={configStrip != null}

                    onClose={() => setConfigStrip(null)}

                    strip={strips[configStrip]}

                    stripIndex={configStrip}

                    onSave={updateStrip}

                    channels={configureChannels}

                    surface={panelBg}

                    border={border}

                    text={text}

                    subText={subText}

                />

            )}

            <CustomTimeRangeDialog

                open={customTimeOpen}

                onClose={() => setCustomTimeOpen(false)}

                value={customRange}

                onApply={({ startText, endText, range }) => {

                    setCustomStart(startText);

                    setCustomEnd(endText);

                    setCustomRange(range);

                    setTimeWinIdx(DEFAULT_TIME_WINDOW_INDEX);

                    setIndexMode('time');

                }}

                surface={panelBg}

                border={border}

                text={text}

                subText={subText}

                accent={accent}

            />

            <EdrExportDialog

                open={exportOpen}

                onClose={() => setExportOpen(false)}

                rows={sorted}

                channels={exportChannels}

                latestTimestamp={sorted.length ? sorted[sorted.length - 1].timestamp : Date.now()}

            />

        </Box>

    );

}





// ---------------------------------------------------------------------------

// One-file standalone EDR page

// ---------------------------------------------------------------------------



const DEFAULT_STRIPS = [

    {

        title: 'Hookload / WOB',

        pens: [

            { channelId: 'drilling.wob', color: '#38bdf8', min: 0, max: 15, enabled: true },

            { channelId: 'drawworks.hook_load', color: '#fbbf24', min: 0, max: 100, enabled: true },

            { channelId: 'drawworks.block_position', color: '#4ade80', min: 0, max: 50, enabled: true }

        ]

    },

    {

        title: 'HTD',

        pens: [

            { channelId: 'htd.rpm', color: '#a78bfa', min: 0, max: 250, enabled: true },

            { channelId: 'htd.torque', color: '#f472b6', min: 0, max: 2000, enabled: true },

            { channelId: 'htd.vertical_speed', color: '#22d3ee', min: -5, max: 5, enabled: true }

        ]

    },

    {

        title: 'CAT ENG',

        pens: [

            { channelId: 'cat_engine.rpm', color: '#fb7185', min: 0, max: 2000, enabled: true },

            { channelId: 'cat_engine.load', color: '#38bdf8', min: 0, max: 100, enabled: true },

            { channelId: 'cat_engine.fuel_temp', color: '#f97316', min: 0, max: 120, enabled: true }

        ]

    },

    {

        title: 'DRILLING',

        pens: [

            { channelId: 'mudpump.flow_out_percentage', color: '#4ade80', min: 0, max: 100, enabled: true },

            { channelId: 'drilling.bit_depth', color: '#fbbf24', min: 0, max: 3000, enabled: true },

            { channelId: 'mudpump.flow_in', color: '#a78bfa', min: 0, max: 1200, enabled: true }

        ]

    }

];



const TOP_READOUTS = [

    'drawworks.hook_load',

    'drilling.wob',

    'mudpump.pressure',

    'mudpump.spm'

];



export default function EdrStandalonePage() {

    // Marks the page so the floating buttons can be moved clear of the legends.
    React.useEffect(() => {
        document.body.classList.add('edr-active');
        return () => document.body.classList.remove('edr-active');
    }, []);

    return (

        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', bgcolor: '#141d31', color: '#ffffff', px: 0.5, py: 0.25, pb: '6px' }}>


            <Box sx={{ flex: '1 1 auto', minHeight: 0 }}>

                <EdrView

                    mode="full"

                    storageKey="edr-main"

                    defaultStrips={DEFAULT_STRIPS}

                    rightReadouts={TOP_READOUTS}

                    forceDarkTheme

                />

            </Box>

        </Box>

    );

}

