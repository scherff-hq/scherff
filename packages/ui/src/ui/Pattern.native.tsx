import { memo } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Defs, G, Path, Pattern as SvgPattern, Rect } from 'react-native-svg'
import { pattern } from '../assets/pattern'
import { tokens } from '../theme/tokens'

const SCALE = pattern.size / pattern.viewBox

function PatternLayer(): React.JSX.Element {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: tokens.color.bg, pointerEvents: 'none' }]} testID="pattern">
      <Svg height="100%" width="100%">
        <Defs>
          <SvgPattern height={pattern.size} id="tile" patternUnits="userSpaceOnUse" width={pattern.size}>
            <G
              fill="none"
              opacity={pattern.opacity}
              transform={[SCALE, 0, 0, SCALE, 0, 0]}
              stroke={pattern.stroke}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={pattern.strokeWidth}
            >
              {pattern.copies.map((matrix, at) => (
                <G key={at} transform={[...matrix]}>
                  {pattern.shapes.map((shape, index) => (
                    <Path d={shape} key={index} />
                  ))}
                </G>
              ))}
            </G>
          </SvgPattern>
        </Defs>
        <Rect fill="url(#tile)" height="100%" width="100%" />
      </Svg>
    </View>
  )
}

export const Pattern = memo(PatternLayer)
