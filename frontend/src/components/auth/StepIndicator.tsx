import { cn } from '@/lib/utils'

interface StepIndicatorProps {
  currentStep: number
  totalSteps: number
  labels: string[]
}

export function StepIndicator({ currentStep, totalSteps, labels }: StepIndicatorProps) {
  return (
    <div className="flex items-start justify-center mb-8 overflow-x-auto pb-1">
      {Array.from({ length: totalSteps }, (_, i) => {
        const step = i + 1
        const isDone = step < currentStep
        const isActive = step === currentStep
        return (
          <div key={step} className="flex items-start shrink-0">
            <div className="flex flex-col items-center">
              <div
                className={cn(
                  'w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-all duration-300',
                  isDone
                    ? 'bg-linear-to-br from-gold to-gold-light text-chosen-blue'
                    : isActive
                      ? 'bg-linear-to-br from-astral to-maya text-chosen-blue ring-2 ring-maya/30'
                      : 'bg-muted dark:bg-atlantic/30 text-foreground/40 dark:text-maya/35 border border-border dark:border-atlantic/40'
                )}
              >
                {isDone ? '✓' : step}
              </div>
              <span
                className={cn(
                  'text-[10px] mt-1 text-center w-14 leading-tight',
                  isActive ? 'text-muted-foreground dark:text-maya' : isDone ? 'text-gold-light/65' : 'text-muted-foreground/60 dark:text-maya/30'
                )}
              >
                {labels[i]}
              </span>
            </div>
            {step < totalSteps && (
              <div
                className={cn(
                  'w-6 sm:w-10 h-px mt-4 mx-0.5 shrink-0 transition-all duration-300',
                  isDone ? 'bg-linear-to-r from-gold-light to-gold' : 'bg-border dark:bg-atlantic/30'
                )}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
