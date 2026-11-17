"""The bundled Enterprise ATT&CK subset BlueMeld starts with offline: the tactics, the techniques
with their plain-language glosses (play mode's description card), and full descriptions for the
techniques the demo uses. `seed/attack.py` loads it."""

from __future__ import annotations

from typing import Final

TacticRow = tuple[str, str, str, str]  # (id, shortname, name, description)
TechniqueRow = tuple[str, str, str, str]  # (id, name, tactic shortnames joined by ",", gloss)

TACTICS: Final[list[TacticRow]] = [
    (
        "TA0043",
        "reconnaissance",
        "Reconnaissance",
        "The adversary is trying to gather information they can use to plan future operations.",
    ),
    (
        "TA0042",
        "resource-development",
        "Resource Development",
        "The adversary is trying to establish resources they can use to support operations.",
    ),
    ("TA0001", "initial-access", "Initial Access", "The adversary is trying to get into your network."),
    ("TA0002", "execution", "Execution", "The adversary is trying to run malicious code."),
    ("TA0003", "persistence", "Persistence", "The adversary is trying to maintain their foothold."),
    (
        "TA0004",
        "privilege-escalation",
        "Privilege Escalation",
        "The adversary is trying to gain higher-level permissions.",
    ),
    ("TA0005", "defense-evasion", "Defense Evasion", "The adversary is trying to avoid being detected."),
    (
        "TA0006",
        "credential-access",
        "Credential Access",
        "The adversary is trying to steal account names and passwords.",
    ),
    ("TA0007", "discovery", "Discovery", "The adversary is trying to figure out your environment."),
    ("TA0008", "lateral-movement", "Lateral Movement", "The adversary is trying to move through your environment."),
    ("TA0009", "collection", "Collection", "The adversary is trying to gather data of interest to their goal."),
    (
        "TA0011",
        "command-and-control",
        "Command and Control",
        "The adversary is trying to communicate with compromised systems to control them.",
    ),
    ("TA0010", "exfiltration", "Exfiltration", "The adversary is trying to steal data."),
    (
        "TA0040",
        "impact",
        "Impact",
        "The adversary is trying to manipulate, interrupt, or destroy your systems and data.",
    ),
]

# (id, name, tactics, gloss)
TECHNIQUES: Final[list[TechniqueRow]] = [
    (
        "T1595",
        "Active Scanning",
        "reconnaissance",
        "Probing the organization's systems from outside to find weak spots",
    ),
    (
        "T1592",
        "Gather Victim Host Information",
        "reconnaissance",
        "Collecting details about the organization's computers",
    ),
    (
        "T1589",
        "Gather Victim Identity Information",
        "reconnaissance",
        "Collecting names, emails, and credentials of staff",
    ),
    ("T1583", "Acquire Infrastructure", "resource-development", "Buying or renting servers and domains for the attack"),
    ("T1583.001", "Domains", "resource-development", "Registering look-alike or throwaway domain names"),
    ("T1587", "Develop Capabilities", "resource-development", "Building their own malware or tools"),
    ("T1588", "Obtain Capabilities", "resource-development", "Acquiring existing malware, tools, or exploits"),
    ("T1608", "Stage Capabilities", "resource-development", "Placing tools on infrastructure ready for use"),
    ("T1566", "Phishing", "initial-access", "Tricking a person with a deceptive message"),
    ("T1566.001", "Spearphishing Attachment", "initial-access", "Phishing with a malicious attachment"),
    ("T1566.002", "Spearphishing Link", "initial-access", "Phishing with a malicious link"),
    (
        "T1566.003",
        "Spearphishing via Service",
        "initial-access",
        "Phishing through a social or chat service instead of email",
    ),
    (
        "T1190",
        "Exploit Public-Facing Application",
        "initial-access",
        "Breaking in through a flaw in an internet-facing system",
    ),
    (
        "T1133",
        "External Remote Services",
        "initial-access,persistence",
        "Getting in through VPN or other remote-access services",
    ),
    (
        "T1078",
        "Valid Accounts",
        "defense-evasion,persistence,privilege-escalation,initial-access",
        "Using a real user's account",
    ),
    (
        "T1078.002",
        "Domain Accounts",
        "defense-evasion,persistence,privilege-escalation,initial-access",
        "Using a real company network account",
    ),
    ("T1195", "Supply Chain Compromise", "initial-access", "Getting in through a supplier's software or hardware"),
    ("T1189", "Drive-by Compromise", "initial-access", "Infecting a computer when a user visits a website"),
    ("T1199", "Trusted Relationship", "initial-access", "Getting in through a trusted partner's access"),
    ("T1059", "Command and Scripting Interpreter", "execution", "Running commands or scripts on a computer"),
    ("T1059.001", "PowerShell", "execution", "Running hidden commands with Windows PowerShell"),
    ("T1059.003", "Windows Command Shell", "execution", "Running commands with the Windows command prompt"),
    ("T1059.004", "Unix Shell", "execution", "Running commands with a Unix or Linux shell"),
    ("T1059.005", "Visual Basic", "execution", "Running Visual Basic or macro code"),
    ("T1059.006", "Python", "execution", "Running Python code"),
    ("T1204", "User Execution", "execution", "Getting a person to open or run something"),
    ("T1204.001", "Malicious Link", "execution", "Getting a person to click a harmful link"),
    ("T1204.002", "Malicious File", "execution", "Getting a person to open a harmful file"),
    (
        "T1047",
        "Windows Management Instrumentation",
        "execution",
        "Running commands through a Windows management feature",
    ),
    ("T1053", "Scheduled Task/Job", "execution,persistence,privilege-escalation", "Using scheduled tasks to run code"),
    (
        "T1053.005",
        "Scheduled Task",
        "execution,persistence,privilege-escalation",
        "Using a Windows scheduled task to run code",
    ),
    ("T1569", "System Services", "execution", "Running code through system services"),
    ("T1569.002", "Service Execution", "execution", "Running code by creating or starting a Windows service"),
    ("T1106", "Native API", "execution", "Running code through low-level system functions"),
    ("T1203", "Exploitation for Client Execution", "execution", "Running code through a flaw in a desktop application"),
    (
        "T1547",
        "Boot or Logon Autostart Execution",
        "persistence,privilege-escalation",
        "Making code start automatically at boot or sign-in",
    ),
    (
        "T1547.001",
        "Registry Run Keys / Startup Folder",
        "persistence,privilege-escalation",
        "Making code start at sign-in through the registry or startup folder",
    ),
    (
        "T1543",
        "Create or Modify System Process",
        "persistence,privilege-escalation",
        "Creating or changing system processes to keep running",
    ),
    (
        "T1543.003",
        "Windows Service",
        "persistence,privilege-escalation",
        "Installing a Windows service to keep running",
    ),
    ("T1136", "Create Account", "persistence", "Creating a new account to keep access"),
    ("T1136.001", "Local Account", "persistence", "Creating a new local account to keep access"),
    ("T1136.002", "Domain Account", "persistence", "Creating a new network account to keep access"),
    ("T1505", "Server Software Component", "persistence", "Planting code inside server software"),
    ("T1505.003", "Web Shell", "persistence", "Planting a backdoor page on a web server"),
    (
        "T1546",
        "Event Triggered Execution",
        "persistence,privilege-escalation",
        "Making code run when a system event happens",
    ),
    (
        "T1546.003",
        "Windows Management Instrumentation Event Subscription",
        "persistence,privilege-escalation",
        "Making code run on a Windows management event",
    ),
    ("T1098", "Account Manipulation", "persistence,privilege-escalation", "Changing accounts to keep or extend access"),
    (
        "T1068",
        "Exploitation for Privilege Escalation",
        "privilege-escalation",
        "Using a software flaw to gain higher permissions",
    ),
    (
        "T1548",
        "Abuse Elevation Control Mechanism",
        "privilege-escalation,defense-evasion",
        "Getting around permission prompts to gain higher rights",
    ),
    (
        "T1548.002",
        "Bypass User Account Control",
        "privilege-escalation,defense-evasion",
        "Getting around the Windows permission prompt",
    ),
    (
        "T1134",
        "Access Token Manipulation",
        "privilege-escalation,defense-evasion",
        "Borrowing another account's security token",
    ),
    (
        "T1055",
        "Process Injection",
        "privilege-escalation,defense-evasion",
        "Hiding code inside another running program",
    ),
    ("T1027", "Obfuscated Files or Information", "defense-evasion", "Disguising code or data so it is hard to inspect"),
    ("T1036", "Masquerading", "defense-evasion", "Making malicious files look legitimate"),
    ("T1036.005", "Match Legitimate Name or Location", "defense-evasion", "Naming malware like a legitimate program"),
    ("T1070", "Indicator Removal", "defense-evasion", "Deleting traces of the intrusion"),
    ("T1070.001", "Clear Windows Event Logs", "defense-evasion", "Erasing Windows logs"),
    ("T1070.004", "File Deletion", "defense-evasion", "Deleting files to cover tracks"),
    ("T1112", "Modify Registry", "defense-evasion", "Changing Windows registry settings"),
    (
        "T1140",
        "Deobfuscate/Decode Files or Information",
        "defense-evasion",
        "Unpacking disguised code on the victim computer",
    ),
    ("T1218", "System Binary Proxy Execution", "defense-evasion", "Running code through trusted Windows programs"),
    ("T1218.005", "Mshta", "defense-evasion", "Running code through the Windows HTML application host"),
    ("T1218.010", "Regsvr32", "defense-evasion", "Running code through the Windows component registration tool"),
    ("T1218.011", "Rundll32", "defense-evasion", "Running code through the Windows DLL loader"),
    ("T1562", "Impair Defenses", "defense-evasion", "Weakening security tools"),
    ("T1562.001", "Disable or Modify Tools", "defense-evasion", "Turning off or changing security software"),
    ("T1564", "Hide Artifacts", "defense-evasion", "Hiding files, accounts, or windows"),
    ("T1497", "Virtualization/Sandbox Evasion", "defense-evasion,discovery", "Avoiding analysis environments"),
    ("T1553", "Subvert Trust Controls", "defense-evasion", "Tricking the system into trusting malicious code"),
    ("T1620", "Reflective Code Loading", "defense-evasion", "Loading code straight into memory without a file"),
    ("T1003", "OS Credential Dumping", "credential-access", "Copying stored passwords and hashes from a computer"),
    ("T1003.001", "LSASS Memory", "credential-access", "Copying passwords from Windows memory"),
    ("T1003.003", "NTDS", "credential-access", "Copying the domain password database"),
    ("T1003.006", "DCSync", "credential-access", "Posing as a domain controller to pull password hashes"),
    ("T1110", "Brute Force", "credential-access", "Guessing passwords"),
    ("T1110.001", "Password Guessing", "credential-access", "Guessing one account's password over and over"),
    ("T1110.003", "Password Spraying", "credential-access", "Trying a few common passwords against many accounts"),
    ("T1558", "Steal or Forge Kerberos Tickets", "credential-access", "Stealing or forging network sign-in tickets"),
    (
        "T1558.003",
        "Kerberoasting",
        "credential-access",
        "Requesting service tickets to crack service passwords offline",
    ),
    ("T1552", "Unsecured Credentials", "credential-access", "Finding passwords left in files or settings"),
    ("T1552.001", "Credentials In Files", "credential-access", "Finding passwords stored in files"),
    ("T1555", "Credentials from Password Stores", "credential-access", "Taking passwords saved in browsers or vaults"),
    ("T1056", "Input Capture", "credential-access,collection", "Recording what a user types"),
    ("T1056.001", "Keylogging", "credential-access,collection", "Recording keystrokes"),
    ("T1557", "Adversary-in-the-Middle", "credential-access,collection", "Intercepting traffic between systems"),
    ("T1087", "Account Discovery", "discovery", "Listing user accounts"),
    ("T1087.002", "Domain Account", "discovery", "Listing network user accounts"),
    ("T1482", "Domain Trust Discovery", "discovery", "Mapping trust between network domains"),
    ("T1083", "File and Directory Discovery", "discovery", "Browsing files and folders"),
    ("T1046", "Network Service Discovery", "discovery", "Scanning for services on the network"),
    ("T1135", "Network Share Discovery", "discovery", "Looking for shared folders"),
    ("T1057", "Process Discovery", "discovery", "Listing running programs"),
    ("T1018", "Remote System Discovery", "discovery", "Listing other computers on the network"),
    ("T1082", "System Information Discovery", "discovery", "Collecting details about the computer"),
    ("T1016", "System Network Configuration Discovery", "discovery", "Checking the computer's network settings"),
    ("T1049", "System Network Connections Discovery", "discovery", "Listing the computer's network connections"),
    ("T1033", "System Owner/User Discovery", "discovery", "Checking who uses the computer"),
    ("T1069", "Permission Groups Discovery", "discovery", "Listing permission groups"),
    ("T1069.002", "Domain Groups", "discovery", "Listing network permission groups"),
    ("T1518", "Software Discovery", "discovery", "Listing installed software"),
    ("T1012", "Query Registry", "discovery", "Reading Windows registry settings"),
    ("T1021", "Remote Services", "lateral-movement", "Moving to another computer through remote-access services"),
    ("T1021.001", "Remote Desktop Protocol", "lateral-movement", "Moving to another computer with Remote Desktop"),
    (
        "T1021.002",
        "SMB/Windows Admin Shares",
        "lateral-movement",
        "Moving to another computer through Windows file sharing",
    ),
    ("T1021.004", "SSH", "lateral-movement", "Moving to another computer with SSH"),
    (
        "T1021.006",
        "Windows Remote Management",
        "lateral-movement",
        "Moving to another computer with Windows remote management",
    ),
    ("T1570", "Lateral Tool Transfer", "lateral-movement", "Copying tools between computers inside the network"),
    (
        "T1550",
        "Use Alternate Authentication Material",
        "defense-evasion,lateral-movement",
        "Signing in with stolen tokens or hashes instead of passwords",
    ),
    ("T1550.002", "Pass the Hash", "defense-evasion,lateral-movement", "Signing in with a stolen password hash"),
    ("T1550.003", "Pass the Ticket", "defense-evasion,lateral-movement", "Signing in with a stolen sign-in ticket"),
    (
        "T1210",
        "Exploitation of Remote Services",
        "lateral-movement",
        "Moving to another computer through a software flaw",
    ),
    ("T1534", "Internal Spearphishing", "lateral-movement", "Phishing colleagues from a compromised account"),
    ("T1005", "Data from Local System", "collection", "Gathering files from the computer"),
    ("T1039", "Data from Network Shared Drive", "collection", "Gathering files from shared drives"),
    ("T1114", "Email Collection", "collection", "Gathering email"),
    ("T1560", "Archive Collected Data", "collection", "Packing stolen data into archives"),
    ("T1560.001", "Archive via Utility", "collection", "Packing stolen data with a compression tool"),
    ("T1074", "Data Staged", "collection", "Gathering stolen data in one place before sending it out"),
    ("T1113", "Screen Capture", "collection", "Taking screenshots"),
    ("T1119", "Automated Collection", "collection", "Gathering data automatically"),
    (
        "T1071",
        "Application Layer Protocol",
        "command-and-control",
        "Talking to the attacker's server over normal web or network protocols",
    ),
    ("T1071.001", "Web Protocols", "command-and-control", "Talking to the attacker's server over web traffic"),
    ("T1071.004", "DNS", "command-and-control", "Talking to the attacker's server through DNS lookups"),
    ("T1105", "Ingress Tool Transfer", "command-and-control", "Downloading attack tools from outside"),
    ("T1573", "Encrypted Channel", "command-and-control", "Encrypting traffic with the attacker's server"),
    ("T1572", "Protocol Tunneling", "command-and-control", "Hiding traffic inside another protocol"),
    ("T1090", "Proxy", "command-and-control", "Relaying traffic through intermediate servers"),
    ("T1219", "Remote Access Software", "command-and-control", "Controlling computers with remote-support software"),
    (
        "T1095",
        "Non-Application Layer Protocol",
        "command-and-control",
        "Talking to the attacker's server over raw network protocols",
    ),
    ("T1568", "Dynamic Resolution", "command-and-control", "Changing server addresses to avoid blocking"),
    ("T1102", "Web Service", "command-and-control", "Using legitimate web services to relay commands"),
    ("T1132", "Data Encoding", "command-and-control", "Encoding command traffic"),
    ("T1001", "Data Obfuscation", "command-and-control", "Disguising command traffic"),
    ("T1008", "Fallback Channels", "command-and-control", "Keeping backup ways to reach the attacker's server"),
    ("T1571", "Non-Standard Port", "command-and-control", "Using unusual network ports"),
    (
        "T1041",
        "Exfiltration Over C2 Channel",
        "exfiltration",
        "Sending stolen data out over the attacker's control channel",
    ),
    (
        "T1048",
        "Exfiltration Over Alternative Protocol",
        "exfiltration",
        "Sending stolen data out over another protocol",
    ),
    ("T1567", "Exfiltration Over Web Service", "exfiltration", "Sending stolen data to a web service"),
    ("T1567.002", "Exfiltration to Cloud Storage", "exfiltration", "Uploading stolen data to cloud storage"),
    ("T1020", "Automated Exfiltration", "exfiltration", "Sending stolen data out automatically"),
    ("T1030", "Data Transfer Size Limits", "exfiltration", "Sending stolen data out in small pieces"),
    ("T1486", "Data Encrypted for Impact", "impact", "Encrypting data to hold it for ransom"),
    ("T1490", "Inhibit System Recovery", "impact", "Deleting backups and recovery options"),
    ("T1489", "Service Stop", "impact", "Stopping important services"),
    ("T1485", "Data Destruction", "impact", "Destroying data"),
    ("T1491", "Defacement", "impact", "Changing visible content such as websites"),
    ("T1498", "Network Denial of Service", "impact", "Flooding the network to disrupt service"),
    ("T1531", "Account Access Removal", "impact", "Locking legitimate users out of accounts"),
    ("T1565", "Data Manipulation", "impact", "Altering data to mislead or disrupt"),
]

DESCRIPTIONS: Final[dict[str, str]] = {
    "T1566.001": (
        "Adversaries may send spearphishing emails with a malicious attachment in an attempt to gain access to "
        "victim systems. The attachment relies on user execution to run."
    ),
    "T1059.001": (
        "Adversaries may abuse PowerShell commands and scripts for execution, including encoded commands and "
        "download cradles that fetch and run code from remote servers."
    ),
    "T1105": (
        "Adversaries may transfer tools or other files from an external system into a compromised environment, "
        "for example over HTTP(S) from attacker-controlled infrastructure."
    ),
    "T1071.001": (
        "Adversaries may communicate using application layer protocols associated with web traffic to avoid "
        "detection by blending in with existing traffic."
    ),
    "T1021.002": (
        "Adversaries may use Valid Accounts to interact with a remote network share using SMB, for example the "
        "ADMIN$ and C$ administrative shares."
    ),
    "T1053.005": (
        "Adversaries may abuse the Windows Task Scheduler to perform task scheduling for initial or recurring "
        "execution of malicious code."
    ),
    "T1003.001": (
        "Adversaries may attempt to access credential material stored in the process memory of the Local Security "
        "Authority Subsystem Service (LSASS)."
    ),
    "T1110.003": (
        "Adversaries may use a single or small list of commonly used passwords against many different accounts to "
        "attempt to acquire valid account credentials."
    ),
    "T1558.003": (
        "Adversaries may abuse a valid Kerberos ticket-granting ticket or sniff network traffic to obtain a "
        "ticket-granting service ticket that may be vulnerable to brute force."
    ),
    "T1567.002": (
        "Adversaries may exfiltrate data to a cloud storage service rather than over their primary command and "
        "control channel."
    ),
    "T1560.001": (
        "Adversaries may use utilities such as 7-Zip, WinRAR, or tar to compress and/or encrypt collected data "
        "prior to exfiltration."
    ),
}
