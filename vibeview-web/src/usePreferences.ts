import {createContext,useContext} from 'react';
import {defaultSettings} from './desktop';

export const WorkspacePreferences=createContext({settings:defaultSettings,configuring:false,gpuFallback:()=>{}});
export function usePreferences(){return useContext(WorkspacePreferences)}
